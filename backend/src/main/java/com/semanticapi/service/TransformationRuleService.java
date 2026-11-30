package com.semanticapi.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.semanticapi.dto.CreateTransformationRuleRequest;
import com.semanticapi.dto.TransformationRuleGenerationResult;
import com.semanticapi.dto.TransformationRuleResponse;
import com.semanticapi.exception.ResourceNotFoundException;
import com.semanticapi.model.*;
import com.semanticapi.repository.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;
import java.util.stream.Collectors;

/**
 * Phase 8 — Transformation Rule Generator.
 *
 * <h2>Responsibilities</h2>
 * <ol>
 *   <li>Consume accepted ({@code AUTO_APPROVED}, {@code REQUIRES_REVIEW})
 *       {@link MatchCandidate} records from a Phase 7 {@link CompatibilityReport}.</li>
 *   <li>Determine the appropriate {@link TransformationRule.Operation} for each candidate.</li>
 *   <li>Validate each rule for safety before storing it.</li>
 *   <li>Persist rules as structured data — never as executable code.</li>
 *   <li>Provide CRUD + approve/reject operations for the REST layer.</li>
 * </ol>
 *
 * <h2>Operation determination (spec § 6.8)</h2>
 * <pre>
 *   sourcePath == targetPath AND sourceType == targetType  → skip (no-op, no rule)
 *   sourcePath == targetPath AND types differ              → TYPE_CONVERSION
 *   flat source → nested target (target contains '.')      → MOVE
 *   nested source → flat target (source contains '.')      → FLATTEN
 *   types differ AND both paths flat (same depth)          → TYPE_CONVERSION + RENAME
 *   source enum + target enum known from schema desc       → ENUM_MAPPING (explicit only)
 *   default (different names, same depth, same type)       → RENAME
 * </pre>
 *
 * <h2>Safety invariants (spec § 7 + additional user requirements)</h2>
 * <ul>
 *   <li>Identical path+type pairs produce no rule (no meaningless RENAME).</li>
 *   <li>ENUM_MAPPING only when source AND target enum values are explicitly available
 *       in schema description metadata and can be mapped deterministically.</li>
 *   <li>COMBINE and SPLIT are not generated from single-candidate matching alone;
 *       they require all source/target paths to be concretely identified.</li>
 *   <li>Every stored rule must be fully executable by Phase 10 using only its
 *       {@code parameters} JSON — no external AI context required.</li>
 *   <li>{@code LOW_CONFIDENCE} and {@code REJECTED} candidates are never processed.</li>
 *   <li>Confidence is never inflated beyond the Phase 6 value.</li>
 *   <li>Generation is idempotent — re-running for the same report replaces all rules.</li>
 * </ul>
 *
 * <h2>Approval model</h2>
 * <ul>
 *   <li>Phase 8 only produces {@code GENERATED} (valid) or {@code INVALID} (failed check).</li>
 *   <li>Phase 9 sets {@code APPROVED} / {@code REJECTED}.</li>
 *   <li>A {@code REQUIRES_REVIEW} candidate produces a {@code GENERATED} rule that
 *       must NOT be auto-approved here — Phase 9 owns that decision.</li>
 * </ul>
 */
@Service
public class TransformationRuleService {

    private static final Logger log = LoggerFactory.getLogger(TransformationRuleService.class);

    // Maximum confidence spread between components in a COMBINE or SPLIT group.
    private static final double GROUPING_CONFIDENCE_BAND = 0.15;

    private static final Set<String> STRING_COMBINE_SPLIT_TYPES = Set.of(
            "string", "str", "text", "varchar", "char"
    );

    // Safe type-conversion pairs: from → set of safe target types.
    // Only these conversions may produce TYPE_CONVERSION rules.
    private static final Map<String, Set<String>> SAFE_TYPE_CONVERSIONS;

    static {
        SAFE_TYPE_CONVERSIONS = new HashMap<>();
        SAFE_TYPE_CONVERSIONS.put("string",  Set.of("integer", "number", "boolean"));
        SAFE_TYPE_CONVERSIONS.put("integer", Set.of("string", "number"));
        SAFE_TYPE_CONVERSIONS.put("number",  Set.of("string", "integer"));
        SAFE_TYPE_CONVERSIONS.put("boolean", Set.of("string"));
        // object and array conversions are never safe at this level
    }

    private final CompatibilityReportRepository       reportRepository;
    private final MatchSessionRepository              sessionRepository;
    private final MatchCandidateRepository            candidateRepository;
    private final SchemaFieldRepository               schemaFieldRepository;
    private final EndpointRepository                  endpointRepository;
    private final TransformationRuleRepository        ruleRepository;
    private final ObjectMapper                        objectMapper;

    public TransformationRuleService(
            CompatibilityReportRepository reportRepository,
            MatchSessionRepository sessionRepository,
            MatchCandidateRepository candidateRepository,
            SchemaFieldRepository schemaFieldRepository,
            EndpointRepository endpointRepository,
            TransformationRuleRepository ruleRepository,
            ObjectMapper objectMapper) {
        this.reportRepository    = reportRepository;
        this.sessionRepository   = sessionRepository;
        this.candidateRepository = candidateRepository;
        this.schemaFieldRepository = schemaFieldRepository;
        this.endpointRepository  = endpointRepository;
        this.ruleRepository      = ruleRepository;
        this.objectMapper        = objectMapper;
    }

    // ══════════════════════════════════════════════════════════
    // Public API
    // ══════════════════════════════════════════════════════════

    /**
     * Generate transformation rules for all accepted candidates in a Phase 7 report.
     *
     * <p>Idempotent: any previously generated rules for the report are deleted first.
     *
     * @param reportId the {@link CompatibilityReport#getId()} from Phase 7
     * @return generation summary including rule list
     */
    @Transactional
    public TransformationRuleGenerationResult generateRules(Long reportId) {
        CompatibilityReport report = reportRepository.findById(reportId)
                .orElseThrow(() -> new ResourceNotFoundException("CompatibilityReport", reportId));

        log.info("Phase 8: generating transformation rules for report {} ({} → {})",
                reportId,
                report.getSourceVersion().getVersion(),
                report.getTargetVersion().getVersion());

        // ── Idempotency: delete existing rules for this report ──
        ruleRepository.deleteByReportId(reportId);

        // ── Load all candidates for the session ─────────────────
        Long sessionId = report.getMatchSession().getId();
        List<MatchCandidate> allCandidates =
                candidateRepository.findBySessionIdWithEndpoints(sessionId);

        log.debug("  loaded {} total candidates for session {}", allCandidates.size(), sessionId);

        // ── Counters ─────────────────────────────────────────────
        int skippedLowConfidence = 0;
        int skippedRejected      = 0;
        int skippedNoOp          = 0;
        int rulesGenerated       = 0;
        int rulesInvalid         = 0;
        int rulesAutoApproved    = 0;

        // Partition accepted candidates by (srcEndpointId:tgtEndpointId:schemaType)
        Map<String, List<CandidateProposal>> partitions = new LinkedHashMap<>();

        for (MatchCandidate candidate : allCandidates) {
            MatchCandidate.ApprovalStatus status = candidate.getApprovalStatus();

            // ── Exclude LOW_CONFIDENCE and REJECTED ───────────────
            if (status == MatchCandidate.ApprovalStatus.LOW_CONFIDENCE) {
                skippedLowConfidence++;
                log.debug("  skipping candidate {} — LOW_CONFIDENCE", candidate.getId());
                continue;
            }
            if (status == MatchCandidate.ApprovalStatus.REJECTED) {
                skippedRejected++;
                log.debug("  skipping candidate {} — REJECTED", candidate.getId());
                continue;
            }
            if (status == MatchCandidate.ApprovalStatus.PENDING) {
                log.debug("  skipping candidate {} — PENDING (Phase 6 not complete)", candidate.getId());
                continue;
            }

            SchemaField srcField = candidate.getSourceField();
            SchemaField tgtField = candidate.getTargetField();

            // Skip cross-boundary REQUEST ↔ RESPONSE pairs when both schema types are known
            String srcSchemaType = srcField.getSchemaType();
            String tgtSchemaType = tgtField.getSchemaType();
            if (srcSchemaType != null && tgtSchemaType != null
                    && !srcSchemaType.equalsIgnoreCase(tgtSchemaType)) {
                continue;
            }

            // ── Check for no-op (identical path AND identical type) ─
            String srcPath = normalizeNull(candidate.getSourcePath());
            String tgtPath = normalizeNull(candidate.getTargetPath());
            String srcType = normalizeNull(srcField.getFieldType());
            String tgtType = normalizeNull(tgtField.getFieldType());

            if (srcPath.equals(tgtPath) && typesMatch(srcType, tgtType)
                    && !hasDifferingEnumMapping(srcField, tgtField)) {
                skippedNoOp++;
                log.debug("  skipping candidate {} — no-op (identical path '{}' and type '{}')",
                        candidate.getId(), srcPath, srcType);
                continue;
            }

            TransformationRule.Operation operation = determineOperation(
                    srcPath, tgtPath, srcType, tgtType, srcField, tgtField);

            TransformationRule rule = buildRule(report, candidate, operation,
                    srcPath, tgtPath, srcType, tgtType);

            String schemaGroup = srcSchemaType != null ? srcSchemaType.toUpperCase() : "DEFAULT";
            String partKey = srcField.getEndpoint().getId() + ":" + tgtField.getEndpoint().getId() + ":" + schemaGroup;
            String srcKey = srcField.getId() != null ? String.valueOf(srcField.getId()) : "P:" + srcPath;
            String tgtKey = tgtField.getId() != null ? String.valueOf(tgtField.getId()) : "P:" + tgtPath;

            partitions.computeIfAbsent(partKey, k -> new ArrayList<>())
                    .add(new CandidateProposal(candidate, operation, rule, srcKey, tgtKey));
        }

        // ── Resolve each partition (1-to-1, COMBINE, SPLIT, INVALID) ─
        List<TransformationRule> candidateRules = new ArrayList<>();
        for (List<CandidateProposal> group : partitions.values()) {
            resolvePartitionProposals(report, group, candidateRules);
        }

        // ── Validate + apply prior-approval cache ───────────────────
        List<TransformationRule> savedRules = new ArrayList<>(candidateRules.size());
        for (TransformationRule rule : candidateRules) {
            List<String> errors = validateRule(rule, rule.getMatchCandidate());
            if (!errors.isEmpty()) {
                rule.setRuleStatus(TransformationRule.RuleStatus.INVALID);
                rule.setValidationErrors(String.join("; ", errors));
                rulesInvalid++;
                log.warn("  rule ({} {} → {}) marked INVALID: {}",
                        rule.getOperation(), rule.getSourcePath(), rule.getTargetPath(), errors);
            } else if (applyPriorApprovalIfMatches(rule, reportId)) {
                rulesAutoApproved++;
            } else {
                rule.setRuleStatus(TransformationRule.RuleStatus.GENERATED);
                rulesGenerated++;
                log.debug("  generated {} rule: {} → {}",
                        rule.getOperation(), rule.getSourcePath(), rule.getTargetPath());
            }
            savedRules.add(rule);
        }

        // ── Persist all at once ─────────────────────────────────
        List<TransformationRule> persistedRules = ruleRepository.saveAll(savedRules);

        log.info("Phase 8: report {} → {} rules generated, {} auto-approved, {} invalid, " +
                "{} skipped (low-conf: {}, rejected: {}, no-op: {})",
                reportId, rulesGenerated, rulesAutoApproved, rulesInvalid,
                skippedLowConfidence + skippedRejected + skippedNoOp,
                skippedLowConfidence, skippedRejected, skippedNoOp);

        // ── Build result ─────────────────────────────────────────
        TransformationRuleGenerationResult result = new TransformationRuleGenerationResult();
        result.setReportId(reportId);
        result.setTotalCandidatesProcessed(allCandidates.size());
        result.setRulesGenerated(rulesGenerated);
        result.setRulesInvalid(rulesInvalid);
        result.setSkippedNoOp(skippedNoOp);
        result.setSkippedLowConfidence(skippedLowConfidence);
        result.setSkippedRejected(skippedRejected);
        result.setRules(persistedRules.stream().map(TransformationRuleResponse::from).toList());

        return result;
    }

    /**
     * Create a custom transformation rule manually (supports COMBINE, SPLIT, or any operation).
     * Custom rules undergo Phase 8 safety validation and start in GENERATED status so
     * explicit Phase 9 approval is still enforced before execution.
     */
    @Transactional
    public TransformationRule createCustomRule(CreateTransformationRuleRequest request) {
        CompatibilityReport report = reportRepository.findById(request.getReportId())
                .orElseThrow(() -> new ResourceNotFoundException("CompatibilityReport", request.getReportId()));
        Endpoint srcEp = endpointRepository.findById(request.getSourceEndpointId())
                .orElseThrow(() -> new ResourceNotFoundException("Endpoint", request.getSourceEndpointId()));
        Endpoint tgtEp = endpointRepository.findById(request.getTargetEndpointId())
                .orElseThrow(() -> new ResourceNotFoundException("Endpoint", request.getTargetEndpointId()));

        TransformationRule.Operation operation;
        try {
            operation = TransformationRule.Operation.valueOf(request.getOperation().trim().toUpperCase());
        } catch (Exception e) {
            throw new IllegalArgumentException(
                    "Invalid operation '" + request.getOperation() + "'. Valid: RENAME, MOVE, FLATTEN, COMBINE, SPLIT, TYPE_CONVERSION, ENUM_MAPPING");
        }

        String srcType = isBlank(request.getSourceType()) ? "string" : request.getSourceType().trim().toLowerCase();
        String tgtType = isBlank(request.getTargetType()) ? "string" : request.getTargetType().trim().toLowerCase();
        String separator = request.getSeparator() != null ? request.getSeparator() : " ";

        TransformationRule rule = new TransformationRule();
        rule.setReport(report);
        rule.setSourceEndpoint(srcEp);
        rule.setTargetEndpoint(tgtEp);
        rule.setSourceEndpointPath(srcEp.getHttpMethod() + " " + srcEp.getPath());
        rule.setTargetEndpointPath(tgtEp.getHttpMethod() + " " + tgtEp.getPath());
        rule.setOperation(operation);
        rule.setSourceType(srcType);
        rule.setTargetType(tgtType);
        rule.setConfidence(1.0);
        rule.setCandidateStatus(MatchCandidate.ApprovalStatus.REQUIRES_REVIEW.name());
        rule.setRuleStatus(TransformationRule.RuleStatus.GENERATED);

        try {
            switch (operation) {
                case COMBINE -> {
                    List<String> srcs = cleanPathList(request.getSourcePaths());
                    if (srcs.size() < 2) {
                        throw new IllegalArgumentException("COMBINE requires at least 2 sourcePaths");
                    }
                    rule.setSourcePath(srcs.get(0));
                    rule.setSourcePaths(objectMapper.writeValueAsString(srcs));
                    rule.setTargetPath(normalizeNull(request.getTargetPath()));
                    Map<String, Object> params = new LinkedHashMap<>();
                    params.put("separator", separator);
                    params.put("order", srcs);
                    rule.setParameters(objectMapper.writeValueAsString(params));
                }
                case SPLIT -> {
                    List<String> tgts = cleanPathList(request.getTargetPaths());
                    if (tgts.size() < 2) {
                        throw new IllegalArgumentException("SPLIT requires at least 2 targetPaths");
                    }
                    rule.setSourcePath(normalizeNull(request.getSourcePath()));
                    rule.setTargetPath(tgts.get(0));
                    rule.setTargetPaths(objectMapper.writeValueAsString(tgts));
                    Map<String, Object> params = new LinkedHashMap<>();
                    params.put("separator", separator);
                    params.put("targets", tgts);
                    rule.setParameters(objectMapper.writeValueAsString(params));
                }
                case TYPE_CONVERSION -> {
                    rule.setSourcePath(normalizeNull(request.getSourcePath()));
                    rule.setTargetPath(normalizeNull(request.getTargetPath()));
                    Map<String, Object> params = new LinkedHashMap<>();
                    params.put("from", srcType);
                    params.put("to", tgtType);
                    rule.setParameters(objectMapper.writeValueAsString(params));
                }
                case ENUM_MAPPING -> {
                    rule.setSourcePath(normalizeNull(request.getSourcePath()));
                    rule.setTargetPath(normalizeNull(request.getTargetPath()));
                    Map<String, Object> params = new LinkedHashMap<>();
                    params.put("mappings", request.getEnumMappings() != null ? request.getEnumMappings() : Map.of());
                    rule.setParameters(objectMapper.writeValueAsString(params));
                }
                default -> {
                    rule.setSourcePath(normalizeNull(request.getSourcePath()));
                    rule.setTargetPath(normalizeNull(request.getTargetPath()));
                    rule.setParameters("{}");
                }
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Failed to serialize rule configuration: " + e.getMessage());
        }

        List<String> errors = validateRule(rule, null);
        if (!errors.isEmpty()) {
            throw new IllegalArgumentException("Custom rule validation failed: " + String.join("; ", errors));
        }

        TransformationRule saved = ruleRepository.save(rule);
        log.info("Phase 8: created custom {} rule #{} for report {} ({} → {})",
                operation, saved.getId(), report.getId(), saved.getSourcePath(), saved.getTargetPath());
        return saved;
    }

    /** Retrieve a single rule by ID. */
    @Transactional(readOnly = true)
    public TransformationRule getRuleById(Long ruleId) {
        return ruleRepository.findById(ruleId)
                .orElseThrow(() -> new ResourceNotFoundException("TransformationRule", ruleId));
    }

    /** All rules for a compatibility report. */
    @Transactional(readOnly = true)
    public List<TransformationRule> getRulesByReport(Long reportId) {
        if (!reportRepository.existsById(reportId)) {
            throw new ResourceNotFoundException("CompatibilityReport", reportId);
        }
        return ruleRepository.findByReportId(reportId);
    }

    /**
     * Rules for a specific (source, target) endpoint pair.
     * No status filter — returns all statuses.
     */
    @Transactional(readOnly = true)
    public List<TransformationRule> getRulesByEndpointPair(Long srcEndpointId, Long tgtEndpointId) {
        return getRulesByEndpointPair(srcEndpointId, tgtEndpointId, null);
    }

    /**
     * Rules for a specific (source, target) endpoint pair with an optional status filter.
     *
     * <p>Phase 10 calls this with {@code ruleStatus = "APPROVED"} to retrieve only
     * executable rules. Passing {@code null} or blank returns all statuses.
     *
     * @param ruleStatus optional filter string (APPROVED, GENERATED, REJECTED, INVALID);
     *                   {@code null} or blank → no filter
     */
    @Transactional(readOnly = true)
    public List<TransformationRule> getRulesByEndpointPair(
            Long srcEndpointId, Long tgtEndpointId, String ruleStatus) {
        if (!endpointRepository.existsById(srcEndpointId)) {
            throw new ResourceNotFoundException("Endpoint", srcEndpointId);
        }
        if (!endpointRepository.existsById(tgtEndpointId)) {
            throw new ResourceNotFoundException("Endpoint", tgtEndpointId);
        }
        if (ruleStatus != null && !ruleStatus.isBlank()) {
            TransformationRule.RuleStatus status;
            try {
                status = TransformationRule.RuleStatus.valueOf(ruleStatus.trim().toUpperCase());
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException(
                        "Invalid ruleStatus value: '" + ruleStatus + "'. " +
                        "Valid values: GENERATED, APPROVED, REJECTED, INVALID");
            }
            return ruleRepository.findByEndpointPairAndStatus(srcEndpointId, tgtEndpointId, status);
        }
        return ruleRepository.findByEndpointPair(srcEndpointId, tgtEndpointId);
    }

    /**
     * Approve a GENERATED rule.
     *
     * <p>Only GENERATED rules may be approved.
     * INVALID rules may not be approved — they must be rejected or re-generated.
     *
     * @param ruleId the rule to approve
     * @param reason optional human-readable approval note
     * @return the updated rule
     */
    @Transactional
    public TransformationRule approveRule(Long ruleId, String reason) {
        TransformationRule rule = getRuleById(ruleId);

        if (rule.getRuleStatus() == TransformationRule.RuleStatus.INVALID) {
            throw new IllegalStateException(
                    "Rule " + ruleId + " is INVALID and cannot be approved. " +
                    "Validation errors: " + rule.getValidationErrors());
        }
        if (rule.getRuleStatus() == TransformationRule.RuleStatus.APPROVED) {
            // Idempotent — already approved, return as-is
            return rule;
        }
        if (rule.getRuleStatus() == TransformationRule.RuleStatus.REJECTED) {
            throw new IllegalStateException(
                    "Rule " + ruleId + " has already been REJECTED and cannot be approved. " +
                    "Re-generate rules for the report to get a fresh GENERATED rule.");
        }

        rule.setRuleStatus(TransformationRule.RuleStatus.APPROVED);
        if (reason != null && !reason.isBlank()) {
            rule.setRejectionReason(null); // clear any previous rejection reason
        }
        log.info("Phase 8: rule {} APPROVED (candidate_status={}, confidence={})",
                ruleId, rule.getCandidateStatus(), rule.getConfidence());
        return ruleRepository.save(rule);
    }

    /**
     * Reject a GENERATED or APPROVED rule.
     *
     * @param ruleId the rule to reject
     * @param reason human-readable rejection reason
     * @return the updated rule
     */
    @Transactional
    public TransformationRule rejectRule(Long ruleId, String reason) {
        TransformationRule rule = getRuleById(ruleId);

        if (rule.getRuleStatus() == TransformationRule.RuleStatus.REJECTED) {
            // Idempotent — already rejected, return as-is
            return rule;
        }

        rule.setRuleStatus(TransformationRule.RuleStatus.REJECTED);
        rule.setRejectionReason(reason != null ? reason : "No reason provided");
        log.info("Phase 8: rule {} REJECTED (reason: {})", ruleId, rule.getRejectionReason());
        return ruleRepository.save(rule);
    }

    // ══════════════════════════════════════════════════════════
    // Operation determination (pure logic — no I/O)
    // ══════════════════════════════════════════════════════════

    /**
     * Determine the appropriate transformation operation for a candidate pair.
     *
     * <p>Decision tree:
     * <ol>
     *   <li>If source and target types differ and the conversion is safe → TYPE_CONVERSION</li>
     *   <li>If source is flat and target is nested (contains '.') → MOVE</li>
     *   <li>If source is nested and target is flat → FLATTEN</li>
     *   <li>If source enum values and target enum values are explicitly available
     *       in schema metadata AND can be mapped 1-to-1 → ENUM_MAPPING</li>
     *   <li>Default: RENAME (different names, same structural depth)</li>
     * </ol>
     *
     * <p>COMBINE and SPLIT are NOT produced by this method because a single
     * MatchCandidate only represents one source→target pair. Multi-field
     * operations require explicit multi-candidate grouping, which Phase 8
     * does not currently perform (per safety requirements — no placeholder rules).
     *
     * @param srcPath   source field path (dot-notation)
     * @param tgtPath   target field path (dot-notation)
     * @param srcType   source field data type from Phase 4
     * @param tgtType   target field data type from Phase 4
     * @param srcField  full source SchemaField for enum inspection
     * @param tgtField  full target SchemaField for enum inspection
     * @return the determined operation
     */
    public TransformationRule.Operation determineOperation(
            String srcPath, String tgtPath,
            String srcType, String tgtType,
            SchemaField srcField, SchemaField tgtField) {

        boolean srcNested = isNested(srcPath);
        boolean tgtNested = isNested(tgtPath);
        boolean typesDiffer = !typesMatch(srcType, tgtType);

        // Priority 1: explicit enum mapping — most specific operation, checked first.
        // Only generate when both source and target enums are available in schema metadata.
        if (hasEnumValues(srcField) && hasEnumValues(tgtField)) {
            Map<String, String> mapping = buildEnumMapping(srcField, tgtField);
            if (!mapping.isEmpty()) {
                return TransformationRule.Operation.ENUM_MAPPING;
            }
        }

        // Priority 2: type conversion — if types differ and conversion is safe.
        // This can coexist with a path change, but we classify by type difference first
        // for flat-to-flat pairs (path change will be reflected in source/target paths).
        if (typesDiffer && isSafeTypeConversion(srcType, tgtType)) {
            return TransformationRule.Operation.TYPE_CONVERSION;
        }

        // Priority 3: structural (nesting) transformation.
        if (!srcNested && tgtNested) {
            return TransformationRule.Operation.MOVE;
        }
        if (srcNested && !tgtNested) {
            return TransformationRule.Operation.FLATTEN;
        }

        // Priority 4: default — RENAME (different names, same structural level).
        return TransformationRule.Operation.RENAME;
    }

    // ══════════════════════════════════════════════════════════
    // Rule building
    // ══════════════════════════════════════════════════════════

    private TransformationRule buildRule(
            CompatibilityReport report,
            MatchCandidate candidate,
            TransformationRule.Operation operation,
            String srcPath, String tgtPath,
            String srcType, String tgtType) {

        Endpoint srcEp = candidate.getSourceField().getEndpoint();
        Endpoint tgtEp = candidate.getTargetField().getEndpoint();

        TransformationRule rule = new TransformationRule();
        rule.setReport(report);
        rule.setMatchCandidate(candidate);
        rule.setSourceEndpoint(srcEp);
        rule.setTargetEndpoint(tgtEp);
        rule.setSourceEndpointPath(srcEp.getHttpMethod() + " " + srcEp.getPath());
        rule.setTargetEndpointPath(tgtEp.getHttpMethod() + " " + tgtEp.getPath());
        rule.setSourcePath(srcPath);
        rule.setTargetPath(tgtPath);
        rule.setOperation(operation);
        rule.setSourceType(srcType);
        rule.setTargetType(tgtType);
        rule.setConfidence(candidate.getConfidence());   // preserved — never inflated
        rule.setCandidateStatus(candidate.getApprovalStatus().name());

        // Build operation-specific parameters JSON
        rule.setParameters(buildParameters(operation, srcType, tgtType,
                candidate.getSourceField(), candidate.getTargetField()));

        return rule;
    }

    /**
     * Build the {@code parameters} JSON object for a rule.
     *
     * <p>Every rule must be executable by Phase 10 using only what is stored here.
     * No external AI context or hidden state may be required.
     *
     * <ul>
     *   <li>RENAME:          {} — paths carry all information</li>
     *   <li>MOVE/FLATTEN:    {} — paths carry all information</li>
     *   <li>TYPE_CONVERSION: {"from":"string","to":"integer"}</li>
     *   <li>ENUM_MAPPING:    {"mappings":{"male":"M","female":"F"}}</li>
     *   <li>COMBINE:         not built here (single-candidate scope)</li>
     *   <li>SPLIT:           not built here (single-candidate scope)</li>
     * </ul>
     */
    private String buildParameters(
            TransformationRule.Operation operation,
            String srcType, String tgtType,
            SchemaField srcField, SchemaField tgtField) {

        try {
            Map<String, Object> params = new LinkedHashMap<>();

            switch (operation) {
                case TYPE_CONVERSION -> {
                    params.put("from", srcType);
                    params.put("to", tgtType);
                }
                case ENUM_MAPPING -> {
                    Map<String, String> mappings = buildEnumMapping(srcField, tgtField);
                    params.put("mappings", mappings);
                }
                // RENAME, MOVE, FLATTEN: no additional parameters needed
                default -> { /* empty params object */ }
            }

            return objectMapper.writeValueAsString(params);
        } catch (Exception e) {
            log.warn("Failed to serialize parameters for operation {}: {}", operation, e.getMessage());
            return "{}";
        }
    }

    // ══════════════════════════════════════════════════════════
    // Validation (safety checks)
    // ══════════════════════════════════════════════════════════

    /**
     * Validate a rule before persisting it as GENERATED.
     *
     * <p>Checks (spec § 7):
     * <ol>
     *   <li>Source path must not be null/blank.</li>
     *   <li>Target path must not be null/blank.</li>
     *   <li>Source endpoint must exist (already guaranteed by FK, but verified).</li>
     *   <li>Target endpoint must exist.</li>
     *   <li>Operation must be a supported enum value.</li>
     *   <li>If TYPE_CONVERSION: the conversion must be in the safe matrix.</li>
     *   <li>If TYPE_CONVERSION: object or array types may not be converted.</li>
     *   <li>If ENUM_MAPPING: parameters must contain a non-empty mappings object.</li>
     *   <li>Confidence must be > 0.</li>
     *   <li>candidateStatus must be AUTO_APPROVED or REQUIRES_REVIEW.</li>
     * </ol>
     *
     * @return list of error strings (empty = valid)
     */
    public List<String> validateRule(TransformationRule rule, MatchCandidate candidate) {
        List<String> errors = new ArrayList<>();

        // Source and target paths must be present
        if (isBlank(rule.getSourcePath())) {
            errors.add("Source path is missing or blank");
        }
        if (isBlank(rule.getTargetPath())) {
            errors.add("Target path is missing or blank");
        }

        // Source and target endpoints must be set
        if (rule.getSourceEndpoint() == null) {
            errors.add("Source endpoint is null");
        }
        if (rule.getTargetEndpoint() == null) {
            errors.add("Target endpoint is null");
        }

        // Confidence must be positive
        if (rule.getConfidence() <= 0.0) {
            errors.add("Confidence must be greater than 0.0 (got " + rule.getConfidence() + ")");
        }

        // Candidate status must be an accepted status
        String cs = rule.getCandidateStatus();
        if (!MatchCandidate.ApprovalStatus.AUTO_APPROVED.name().equals(cs) &&
                !MatchCandidate.ApprovalStatus.REQUIRES_REVIEW.name().equals(cs)) {
            errors.add("candidateStatus must be AUTO_APPROVED or REQUIRES_REVIEW (got " + cs + ")");
        }

        // Global check: object and array type fields cannot be transformed by any rule.
        // A RENAME/MOVE/FLATTEN that encounters object→string (etc.) is just as unsafe
        // as a TYPE_CONVERSION. Flag them here so no rule slips through undetected.
        String srcType = normalizeNull(rule.getSourceType());
        String tgtType = normalizeNull(rule.getTargetType());

        // Operation-specific validation — null check first to guard everything below
        if (rule.getOperation() == null) {
            errors.add("Operation is null");
            return errors;
        }

        if (rule.getOperation() != TransformationRule.Operation.TYPE_CONVERSION) {
            // For non-TYPE_CONVERSION rules, the source and target types should match.
            // If they differ AND one is an unsafe type, the rule cannot be executed deterministically.
            if (!typesMatch(srcType, tgtType) && (isUnsafeType(srcType) || isUnsafeType(tgtType))) {
                errors.add("Unsafe: rule involves incompatible types where one side is object/array: "
                        + srcType + " → " + tgtType
                        + ". This transformation cannot be represented deterministically.");
            }
        }

        switch (rule.getOperation()) {
            case TYPE_CONVERSION -> {
                if (isUnsafeType(srcType) || isUnsafeType(tgtType)) {
                    errors.add("TYPE_CONVERSION involving object or array types is unsafe: "
                            + srcType + " → " + tgtType);
                } else if (!isSafeTypeConversion(srcType, tgtType)) {
                    errors.add("Unsupported type conversion: " + srcType + " → " + tgtType);
                }
            }
            case ENUM_MAPPING -> {
                // Verify the parameters contain a non-empty mappings object
                if (isBlank(rule.getParameters()) || "{}".equals(rule.getParameters().trim())) {
                    errors.add("ENUM_MAPPING rule has no mappings in parameters — " +
                            "cannot generate without explicit schema enum metadata");
                } else {
                    try {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> params = objectMapper.readValue(rule.getParameters(), Map.class);
                        Object mappings = params.get("mappings");
                        if (!(mappings instanceof Map) || ((Map<?,?>) mappings).isEmpty()) {
                            errors.add("ENUM_MAPPING parameters contain no valid 'mappings' entries");
                        }
                    } catch (Exception e) {
                        errors.add("ENUM_MAPPING parameters JSON is malformed: " + e.getMessage());
                    }
                }
            }
            case COMBINE -> {
                validateMultiPaths(rule.getSourcePaths(), "COMBINE rule requires sourcePaths (at least 2 paths)", errors);
            }
            case SPLIT -> {
                validateMultiPaths(rule.getTargetPaths(), "SPLIT rule requires targetPaths (at least 2 paths)", errors);
            }
            default -> { /* RENAME, MOVE, FLATTEN: no extra validation */ }
        }

        return errors;
    }

    // ══════════════════════════════════════════════════════════
    // Enum mapping helpers
    // ══════════════════════════════════════════════════════════

    /**
     * Check whether a SchemaField has enum values available in its description.
     *
     * <p>Phase 4 stores enum values as a comma-separated list in the {@code description}
     * field of a SchemaField if the schema specifies an {@code enum} array.
     * We detect this by looking for common enum value patterns.
     *
     * <p>This is intentionally conservative — it only returns true when there is clear
     * evidence of enumerated values, not when the field merely has a description.
     */
    public boolean hasEnumValues(SchemaField field) {
        String desc = field.getDescription();
        if (desc == null || desc.isBlank()) return false;
        String trimmed = desc.trim();

        // Phase 4 stores enum metadata as "enum:[val1,val2]" (optionally preceded by description)
        String enumBody = extractBracketedEnumBody(trimmed);
        if (enumBody != null) {
            return !parseCommaSeparatedTokens(enumBody).isEmpty();
        }

        // Direct bracketed format: "[male, female]"
        if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
            return trimmed.length() > 2;
        }
        // Comma-separated single-token list
        String[] parts = trimmed.split(",");
        if (parts.length < 2) return false;
        // Each part should be a short token (not a long sentence)
        for (String part : parts) {
            if (part.trim().length() > 50) return false; // looks like a description, not an enum
        }
        return true;
    }

    /**
     * Build a deterministic enum value mapping from source to target schema metadata.
     *
     * <p>Only creates entries when both sides have equal-length enum value lists
     * and the values can be paired positionally. This is a conservative approach:
     * if the lists don't align, no mapping is produced (the caller should then
     * fall back to RENAME or not generate ENUM_MAPPING at all).
     *
     * @return map from source enum value → target enum value (empty if not deterministic)
     */
    public Map<String, String> buildEnumMapping(SchemaField srcField, SchemaField tgtField) {
        List<String> srcValues = parseEnumValues(srcField.getDescription());
        List<String> tgtValues = parseEnumValues(tgtField.getDescription());

        if (srcValues.isEmpty() || tgtValues.isEmpty()) return Collections.emptyMap();
        if (srcValues.size() != tgtValues.size()) {
            // Unequal lengths → cannot create a deterministic 1-to-1 mapping
            log.debug("  ENUM_MAPPING skipped — unequal enum list lengths: {} vs {}",
                    srcValues.size(), tgtValues.size());
            return Collections.emptyMap();
        }

        Map<String, String> mapping = new LinkedHashMap<>();
        for (int i = 0; i < srcValues.size(); i++) {
            mapping.put(srcValues.get(i), tgtValues.get(i));
        }
        return mapping;
    }

    private boolean hasDifferingEnumMapping(SchemaField srcField, SchemaField tgtField) {
        if (srcField == null || tgtField == null) return false;
        if (!hasEnumValues(srcField) || !hasEnumValues(tgtField)) return false;
        Map<String, String> mapping = buildEnumMapping(srcField, tgtField);
        if (mapping.isEmpty()) return false;
        return mapping.entrySet().stream().anyMatch(e -> !e.getKey().equals(e.getValue()));
    }

    private String extractBracketedEnumBody(String description) {
        int idx = description.indexOf("enum:[");
        if (idx < 0) return null;
        int start = idx + "enum:[".length();
        int end = description.indexOf(']', start);
        if (end < 0) return null;
        return description.substring(start, end);
    }

    private List<String> parseEnumValues(String description) {
        if (description == null || description.isBlank()) return Collections.emptyList();
        String trimmed = description.trim();
        String enumBody = extractBracketedEnumBody(trimmed);
        if (enumBody != null) {
            return parseCommaSeparatedTokens(enumBody);
        }
        // Handle JSON-array notation: ["male", "female"] or [male, female]
        if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
            trimmed = trimmed.substring(1, trimmed.length() - 1);
        }
        return parseCommaSeparatedTokens(trimmed);
    }

    private List<String> parseCommaSeparatedTokens(String text) {
        return Arrays.stream(text.split(","))
                .map(String::trim)
                .map(s -> s.replaceAll("^\"|\"$", "")) // strip surrounding quotes
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toList());
    }

    // ══════════════════════════════════════════════════════════
    // Type helpers
    // ══════════════════════════════════════════════════════════

    /**
     * Returns true if the conversion from srcType to tgtType is in the safe matrix.
     */
    public boolean isSafeTypeConversion(String srcType, String tgtType) {
        if (srcType == null || tgtType == null) return false;
        Set<String> safeTargets = SAFE_TYPE_CONVERSIONS.get(srcType.toLowerCase());
        return safeTargets != null && safeTargets.contains(tgtType.toLowerCase());
    }

    private boolean isUnsafeType(String type) {
        if (type == null) return false;
        return "object".equalsIgnoreCase(type) || "array".equalsIgnoreCase(type);
    }

    private boolean typesMatch(String t1, String t2) {
        if (t1 == null && t2 == null) return true;
        if (t1 == null || t2 == null) return false;
        return t1.equalsIgnoreCase(t2);
    }

    // ══════════════════════════════════════════════════════════
    // Path helpers
    // ══════════════════════════════════════════════════════════

    /** Returns true if the path contains a '.' (i.e., it is a nested field path). */
    public boolean isNested(String path) {
        return path != null && !path.isBlank() && path.contains(".");
    }

    // ══════════════════════════════════════════════════════════
    // General helpers
    // ══════════════════════════════════════════════════════════

    private String normalizeNull(String s) {
        return s == null ? "" : s.trim();
    }

    private boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    // ══════════════════════════════════════════════════════════
    // Multi-field grouping (COMBINE / SPLIT) helpers
    // ══════════════════════════════════════════════════════════

    private record CandidateProposal(
            MatchCandidate candidate,
            TransformationRule.Operation operation,
            TransformationRule rule,
            String srcKey,
            String tgtKey
    ) {}

    private void resolvePartitionProposals(
            CompatibilityReport report,
            List<CandidateProposal> group,
            List<TransformationRule> outRules) {

        // Deduplicate by (srcKey, tgtKey), keeping highest confidence
        Map<String, CandidateProposal> deduped = new LinkedHashMap<>();
        for (CandidateProposal p : group) {
            String pairKey = p.srcKey() + "→" + p.tgtKey();
            CandidateProposal existing = deduped.get(pairKey);
            if (existing == null || p.candidate().getConfidence() > existing.candidate().getConfidence()) {
                deduped.put(pairKey, p);
            }
        }

        List<CandidateProposal> validNonRename = new ArrayList<>();
        List<CandidateProposal> validNonStringRename = new ArrayList<>();
        List<CandidateProposal> renamePool = new ArrayList<>();

        Map<String, Double> bestNonRenameBySrc = new HashMap<>();
        Map<String, Double> bestNonRenameByTgt = new HashMap<>();

        for (CandidateProposal p : deduped.values()) {
            List<String> errors = validateRule(p.rule(), p.candidate());
            if (!errors.isEmpty()) {
                outRules.add(p.rule()); // preserved for INVALID classification downstream
                continue;
            }
            double conf = p.candidate().getConfidence();
            if (p.operation() != TransformationRule.Operation.RENAME) {
                validNonRename.add(p);
                bestNonRenameBySrc.merge(p.srcKey(), conf, Math::max);
                bestNonRenameByTgt.merge(p.tgtKey(), conf, Math::max);
            } else if (isCombineSplitType(p.rule().getSourceType())
                    && isCombineSplitType(p.rule().getTargetType())) {
                renamePool.add(p);
            } else {
                validNonStringRename.add(p);
            }
        }

        // Emit valid non-RENAME and non-string RENAME rules directly
        for (CandidateProposal p : validNonRename) {
            outRules.add(p.rule());
        }
        for (CandidateProposal p : validNonStringRename) {
            outRules.add(p.rule());
        }

        // Exclude fields from COMBINE/SPLIT when already explained by a stronger or equal non-RENAME op
        Map<String, Double> bestRenameBySrc = new HashMap<>();
        Map<String, Double> bestRenameByTgt = new HashMap<>();
        for (CandidateProposal p : renamePool) {
            double conf = p.candidate().getConfidence();
            bestRenameBySrc.merge(p.srcKey(), conf, Math::max);
            bestRenameByTgt.merge(p.tgtKey(), conf, Math::max);
        }

        renamePool.removeIf(p -> {
            double srcNonRename = bestNonRenameBySrc.getOrDefault(p.srcKey(), -1.0);
            double tgtNonRename = bestNonRenameByTgt.getOrDefault(p.tgtKey(), -1.0);
            double srcBestRename = bestRenameBySrc.getOrDefault(p.srcKey(), 0.0);
            double tgtBestRename = bestRenameByTgt.getOrDefault(p.tgtKey(), 0.0);
            return srcNonRename >= srcBestRename || tgtNonRename >= tgtBestRename;
        });

        // Resolve remaining string-RENAME pool into 1-to-1 RENAME, COMBINE (N→1), or SPLIT (1→N)
        renamePool.sort(Comparator
                .comparingDouble((CandidateProposal p) -> p.candidate().getConfidence()).reversed()
                .thenComparing(CandidateProposal::srcKey)
                .thenComparing(CandidateProposal::tgtKey));

        while (!renamePool.isEmpty()) {
            CandidateProposal top = renamePool.get(0);
            String topSrc = top.srcKey();
            String topTgt = top.tgtKey();
            double topConf = top.candidate().getConfidence();

            // Check COMBINE: >= 2 distinct sources whose best remaining target is topTgt
            List<CandidateProposal> combineGroup = findCoherentCombineGroup(renamePool, topTgt, topConf);
            if (combineGroup.size() >= 2 && hasExclusivePartner(combineGroup, top, p -> countTargetsInPool(renamePool, p.srcKey()) == 1)) {
                outRules.add(buildCombineRule(report, combineGroup));
                Set<String> consumedSources = combineGroup.stream().map(CandidateProposal::srcKey).collect(Collectors.toSet());
                renamePool.removeIf(p -> consumedSources.contains(p.srcKey()) || p.tgtKey().equals(topTgt));
                continue;
            }

            // Check SPLIT: >= 2 distinct targets whose best remaining source is topSrc
            List<CandidateProposal> splitGroup = findCoherentSplitGroup(renamePool, topSrc, topConf);
            if (splitGroup.size() >= 2 && hasExclusivePartner(splitGroup, top, p -> countSourcesInPool(renamePool, p.tgtKey()) == 1)) {
                outRules.add(buildSplitRule(report, splitGroup));
                Set<String> consumedTargets = splitGroup.stream().map(CandidateProposal::tgtKey).collect(Collectors.toSet());
                renamePool.removeIf(p -> p.srcKey().equals(topSrc) || consumedTargets.contains(p.tgtKey()));
                continue;
            }

            // Default: clean 1-to-1 RENAME
            outRules.add(top.rule());
            renamePool.removeIf(p -> p.srcKey().equals(topSrc) || p.tgtKey().equals(topTgt));
        }
    }

    private List<CandidateProposal> findCoherentCombineGroup(
            List<CandidateProposal> pool, String tgtKey, double anchorConf) {
        List<CandidateProposal> result = new ArrayList<>();
        Set<String> seenNormalized = new HashSet<>();
        for (CandidateProposal p : pool) {
            if (!p.tgtKey().equals(tgtKey)) continue;
            if (anchorConf - p.candidate().getConfidence() > GROUPING_CONFIDENCE_BAND) continue;
            if (!bestRemainingTarget(pool, p.srcKey()).equals(tgtKey)) continue;
            String norm = normalizeNull(p.candidate().getSourceNormalized());
            if (!norm.isEmpty() && !seenNormalized.add(norm)) continue;
            result.add(p);
        }
        return result;
    }

    private List<CandidateProposal> findCoherentSplitGroup(
            List<CandidateProposal> pool, String srcKey, double anchorConf) {
        List<CandidateProposal> result = new ArrayList<>();
        Set<String> seenNormalized = new HashSet<>();
        for (CandidateProposal p : pool) {
            if (!p.srcKey().equals(srcKey)) continue;
            if (anchorConf - p.candidate().getConfidence() > GROUPING_CONFIDENCE_BAND) continue;
            if (!bestRemainingSource(pool, p.tgtKey()).equals(srcKey)) continue;
            String norm = normalizeNull(p.candidate().getTargetNormalized());
            if (!norm.isEmpty() && !seenNormalized.add(norm)) continue;
            result.add(p);
        }
        return result;
    }

    private boolean hasExclusivePartner(
            List<CandidateProposal> group,
            CandidateProposal top,
            java.util.function.Predicate<CandidateProposal> exclusiveCheck) {
        return group.stream().anyMatch(p -> !p.equals(top) && exclusiveCheck.test(p));
    }

    private String bestRemainingTarget(List<CandidateProposal> pool, String srcKey) {
        return pool.stream()
                .filter(p -> p.srcKey().equals(srcKey))
                .max(Comparator.comparingDouble(p -> p.candidate().getConfidence()))
                .map(CandidateProposal::tgtKey)
                .orElse("");
    }

    private String bestRemainingSource(List<CandidateProposal> pool, String tgtKey) {
        return pool.stream()
                .filter(p -> p.tgtKey().equals(tgtKey))
                .max(Comparator.comparingDouble(p -> p.candidate().getConfidence()))
                .map(CandidateProposal::srcKey)
                .orElse("");
    }

    private long countTargetsInPool(List<CandidateProposal> pool, String srcKey) {
        return pool.stream().filter(p -> p.srcKey().equals(srcKey)).map(CandidateProposal::tgtKey).distinct().count();
    }

    private long countSourcesInPool(List<CandidateProposal> pool, String tgtKey) {
        return pool.stream().filter(p -> p.tgtKey().equals(tgtKey)).map(CandidateProposal::srcKey).distinct().count();
    }

    private TransformationRule buildCombineRule(CompatibilityReport report, List<CandidateProposal> group) {
        List<CandidateProposal> ordered = group.stream()
                .sorted(Comparator
                        .comparing((CandidateProposal p) -> Optional.ofNullable(p.candidate().getSourceField().getId()).orElse(Long.MAX_VALUE))
                        .thenComparing(p -> p.rule().getSourcePath()))
                .toList();

        CandidateProposal primary = ordered.get(0);
        List<String> srcPaths = ordered.stream().map(p -> p.rule().getSourcePath()).toList();
        TransformationRule rule = initializeMultiFieldRule(
                report, ordered, TransformationRule.Operation.COMBINE,
                srcPaths.get(0), primary.rule().getTargetPath(),
                primary.rule().getSourceType(), primary.rule().getTargetType());

        try {
            rule.setSourcePaths(objectMapper.writeValueAsString(srcPaths));
            Map<String, Object> params = new LinkedHashMap<>();
            params.put("separator", " ");
            params.put("order", srcPaths);
            rule.setParameters(objectMapper.writeValueAsString(params));
        } catch (Exception e) {
            log.warn("Failed to serialize COMBINE metadata: {}", e.getMessage());
            rule.setSourcePaths("[]");
            rule.setParameters("{}");
        }
        return rule;
    }

    private TransformationRule buildSplitRule(CompatibilityReport report, List<CandidateProposal> group) {
        List<CandidateProposal> ordered = group.stream()
                .sorted(Comparator
                        .comparing((CandidateProposal p) -> Optional.ofNullable(p.candidate().getTargetField().getId()).orElse(Long.MAX_VALUE))
                        .thenComparing(p -> p.rule().getTargetPath()))
                .toList();

        CandidateProposal primary = ordered.get(0);
        List<String> tgtPaths = ordered.stream().map(p -> p.rule().getTargetPath()).toList();
        TransformationRule rule = initializeMultiFieldRule(
                report, ordered, TransformationRule.Operation.SPLIT,
                primary.rule().getSourcePath(), tgtPaths.get(0),
                primary.rule().getSourceType(), primary.rule().getTargetType());

        try {
            rule.setTargetPaths(objectMapper.writeValueAsString(tgtPaths));
            Map<String, Object> params = new LinkedHashMap<>();
            params.put("separator", " ");
            params.put("targets", tgtPaths);
            rule.setParameters(objectMapper.writeValueAsString(params));
        } catch (Exception e) {
            log.warn("Failed to serialize SPLIT metadata: {}", e.getMessage());
            rule.setTargetPaths("[]");
            rule.setParameters("{}");
        }
        return rule;
    }

    private TransformationRule initializeMultiFieldRule(
            CompatibilityReport report,
            List<CandidateProposal> ordered,
            TransformationRule.Operation operation,
            String primarySourcePath,
            String primaryTargetPath,
            String sourceType,
            String targetType) {

        CandidateProposal primary = ordered.get(0);
        CandidateProposal bestAnchor = ordered.stream()
                .max(Comparator.comparingDouble(p -> p.candidate().getConfidence()))
                .orElse(primary);
        double minConfidence = ordered.stream()
                .mapToDouble(p -> p.candidate().getConfidence())
                .min().orElse(0.0);
        boolean allAuto = ordered.stream()
                .allMatch(p -> MatchCandidate.ApprovalStatus.AUTO_APPROVED == p.candidate().getApprovalStatus());

        Endpoint srcEp = primary.candidate().getSourceField().getEndpoint();
        Endpoint tgtEp = primary.candidate().getTargetField().getEndpoint();

        TransformationRule rule = new TransformationRule();
        rule.setReport(report);
        rule.setMatchCandidate(bestAnchor.candidate());
        rule.setSourceEndpoint(srcEp);
        rule.setTargetEndpoint(tgtEp);
        rule.setSourceEndpointPath(srcEp.getHttpMethod() + " " + srcEp.getPath());
        rule.setTargetEndpointPath(tgtEp.getHttpMethod() + " " + tgtEp.getPath());
        rule.setSourcePath(primarySourcePath);
        rule.setTargetPath(primaryTargetPath);
        rule.setOperation(operation);
        rule.setSourceType(sourceType);
        rule.setTargetType(targetType);
        rule.setConfidence(minConfidence);
        rule.setCandidateStatus(allAuto
                ? MatchCandidate.ApprovalStatus.AUTO_APPROVED.name()
                : MatchCandidate.ApprovalStatus.REQUIRES_REVIEW.name());
        return rule;
    }

    private boolean applyPriorApprovalIfMatches(TransformationRule rule, Long currentReportId) {
        List<TransformationRule> prior = ruleRepository.findPreviouslyApproved(
                rule.getSourcePath(), rule.getTargetPath(), rule.getOperation(), currentReportId);
        for (TransformationRule prev : prior) {
            if (Objects.equals(rule.getSourcePaths(), prev.getSourcePaths())
                    && Objects.equals(rule.getTargetPaths(), prev.getTargetPaths())
                    && Objects.equals(rule.getParameters(), prev.getParameters())) {
                rule.setRuleStatus(TransformationRule.RuleStatus.APPROVED);
                rule.setApprovedAt(java.time.Instant.now());
                rule.setApprovalNote(String.format(
                        "Auto-approved: matches previously approved rule #%d (report #%d)",
                        prev.getId(), prev.getReport().getId()));
                log.info("  rule ({} {} → {}) auto-approved (matches rule #{} from report #{})",
                        rule.getOperation(), rule.getSourcePath(), rule.getTargetPath(),
                        prev.getId(), prev.getReport().getId());
                return true;
            }
        }
        return false;
    }

    private void validateMultiPaths(String rawJson, String missingMessage, List<String> errors) {
        if (isBlank(rawJson)) {
            errors.add(missingMessage);
            return;
        }
        try {
            List<String> paths = objectMapper.readValue(rawJson, new TypeReference<List<String>>() {});
            long nonBlankCount = paths.stream().filter(p -> p != null && !p.isBlank()).count();
            if (nonBlankCount < 2) {
                errors.add(missingMessage);
            }
        } catch (Exception e) {
            errors.add("Multi-path JSON array is malformed: " + e.getMessage());
        }
    }

    private List<String> cleanPathList(List<String> raw) {
        if (raw == null) return List.of();
        return raw.stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .distinct()
                .toList();
    }

    private boolean isCombineSplitType(String type) {
        return type != null && STRING_COMBINE_SPLIT_TYPES.contains(type.toLowerCase());
    }
}
