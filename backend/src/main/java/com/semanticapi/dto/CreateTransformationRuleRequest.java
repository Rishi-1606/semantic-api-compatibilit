package com.semanticapi.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.util.List;
import java.util.Map;

/**
 * Request body for {@code POST /api/transformation-rules}.
 *
 * <p>Allows creating a custom structured transformation rule (such as
 * {@code COMBINE} or {@code SPLIT} with custom separators, or any of the
 * 7 supported operations) attached to an existing compatibility report.
 * Newly created custom rules always start in {@code GENERATED} status
 * so Phase 9 safety re-validation and human approval are still enforced.
 */
public class CreateTransformationRuleRequest {

    @NotNull(message = "reportId is required")
    private Long reportId;

    @NotNull(message = "sourceEndpointId is required")
    private Long sourceEndpointId;

    @NotNull(message = "targetEndpointId is required")
    private Long targetEndpointId;

    @NotBlank(message = "operation is required")
    private String operation;

    private String sourcePath;
    private String targetPath;

    /** Source paths for COMBINE (at least 2). */
    private List<String> sourcePaths;

    /** Target paths for SPLIT (at least 2). */
    private List<String> targetPaths;

    /** Optional separator for COMBINE / SPLIT (defaults to a single space). */
    private String separator;

    private String sourceType;
    private String targetType;

    /** Explicit key->value map for ENUM_MAPPING. */
    private Map<String, String> enumMappings;

    public Long                getReportId()                          { return reportId; }
    public void                setReportId(Long reportId)             { this.reportId = reportId; }
    public Long                getSourceEndpointId()                  { return sourceEndpointId; }
    public void                setSourceEndpointId(Long id)           { this.sourceEndpointId = id; }
    public Long                getTargetEndpointId()                  { return targetEndpointId; }
    public void                setTargetEndpointId(Long id)           { this.targetEndpointId = id; }
    public String              getOperation()                         { return operation; }
    public void                setOperation(String operation)         { this.operation = operation; }
    public String              getSourcePath()                        { return sourcePath; }
    public void                setSourcePath(String sourcePath)       { this.sourcePath = sourcePath; }
    public String              getTargetPath()                        { return targetPath; }
    public void                setTargetPath(String targetPath)       { this.targetPath = targetPath; }
    public List<String>        getSourcePaths()                       { return sourcePaths; }
    public void                setSourcePaths(List<String> paths)     { this.sourcePaths = paths; }
    public List<String>        getTargetPaths()                       { return targetPaths; }
    public void                setTargetPaths(List<String> paths)     { this.targetPaths = paths; }
    public String              getSeparator()                         { return separator; }
    public void                setSeparator(String separator)         { this.separator = separator; }
    public String              getSourceType()                        { return sourceType; }
    public void                setSourceType(String sourceType)       { this.sourceType = sourceType; }
    public String              getTargetType()                        { return targetType; }
    public void                setTargetType(String targetType)       { this.targetType = targetType; }
    public Map<String, String> getEnumMappings()                      { return enumMappings; }
    public void                setEnumMappings(Map<String, String> m) { this.enumMappings = m; }
}
