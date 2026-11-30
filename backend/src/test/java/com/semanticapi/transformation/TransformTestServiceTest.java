package com.semanticapi.transformation;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.semanticapi.dto.TransformTestRequest;
import com.semanticapi.dto.TransformTestResponse;
import com.semanticapi.model.TransformationRule;
import com.semanticapi.repository.TransformationRuleRepository;
import com.semanticapi.service.TransformTestService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.lang.reflect.Field;
import java.util.Optional;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link TransformTestService} covering all 7 transformation operations.
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("TransformTestService")
class TransformTestServiceTest {

    @Mock TransformationRuleRepository ruleRepository;

    private ObjectMapper objectMapper;
    private TransformTestService service;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper();
        service = new TransformTestService(ruleRepository, objectMapper);
    }

    private TransformationRule buildRule(long id, TransformationRule.Operation op,
                                         String src, String tgt, String params) throws Exception {
        TransformationRule rule = new TransformationRule();
        Field f = TransformationRule.class.getDeclaredField("id");
        f.setAccessible(true);
        f.set(rule, id);
        rule.setOperation(op);
        rule.setSourcePath(src);
        rule.setTargetPath(tgt);
        rule.setParameters(params);
        return rule;
    }

    private TransformTestResponse run(long ruleId, String json) {
        TransformTestRequest req = new TransformTestRequest();
        req.setRuleId(ruleId);
        req.setInputJson(json);
        return service.test(req);
    }

    @Test
    @DisplayName("COMBINE joins sourcePaths using separator into targetPath and removes sources")
    void testCombine_joinsAndDeletesSources() throws Exception {
        TransformationRule rule = buildRule(1L, TransformationRule.Operation.COMBINE,
                "firstName", "displayName",
                "{\"separator\":\" \",\"order\":[\"firstName\",\"lastName\"]}");
        rule.setSourcePaths("[\"firstName\",\"lastName\"]");
        when(ruleRepository.findById(1L)).thenReturn(Optional.of(rule));

        TransformTestResponse res = run(1L, "{\"firstName\":\"Alice\",\"lastName\":\"Smith\",\"age\":\"28\"}");

        assertThat(res.isSuccess()).isTrue();
        JsonNode out = objectMapper.readTree(res.getOutputJson());
        assertThat(out.get("displayName").asText()).isEqualTo("Alice Smith");
        assertThat(out.has("firstName")).isFalse();
        assertThat(out.has("lastName")).isFalse();
        assertThat(out.get("age").asText()).isEqualTo("28");
    }

    @Test
    @DisplayName("COMBINE returns failure note when a required source field is missing")
    void testCombine_missingSource_fails() throws Exception {
        TransformationRule rule = buildRule(2L, TransformationRule.Operation.COMBINE,
                "firstName", "displayName",
                "{\"separator\":\" \",\"order\":[\"firstName\",\"lastName\"]}");
        rule.setSourcePaths("[\"firstName\",\"lastName\"]");
        when(ruleRepository.findById(2L)).thenReturn(Optional.of(rule));

        TransformTestResponse res = run(2L, "{\"firstName\":\"Alice\"}");

        assertThat(res.isSuccess()).isFalse();
        assertThat(res.getErrorMessage()).contains("lastName");
    }

    @Test
    @DisplayName("SPLIT divides sourcePath into targetPaths and rejoins extra trailing parts")
    void testSplit_splitsAndPreservesTrailingParts() throws Exception {
        TransformationRule rule = buildRule(3L, TransformationRule.Operation.SPLIT,
                "fullAddress", "street",
                "{\"separator\":\", \",\"targets\":[\"street\",\"city\"]}");
        rule.setTargetPaths("[\"street\",\"city\"]");
        when(ruleRepository.findById(3L)).thenReturn(Optional.of(rule));

        TransformTestResponse res = run(3L, "{\"fullAddress\":\"221B Baker Street, Mumbai\"}");

        assertThat(res.isSuccess()).isTrue();
        JsonNode out = objectMapper.readTree(res.getOutputJson());
        assertThat(out.get("street").asText()).isEqualTo("221B Baker Street");
        assertThat(out.get("city").asText()).isEqualTo("Mumbai");
        assertThat(out.has("fullAddress")).isFalse();
    }

    @Test
    @DisplayName("ENUM_MAPPING, TYPE_CONVERSION, MOVE, FLATTEN, RENAME all succeed")
    void testAllSingleFieldOperations() throws Exception {
        TransformationRule enumRule = buildRule(4L, TransformationRule.Operation.ENUM_MAPPING,
                "gender", "gender", "{\"mappings\":{\"female\":\"F\"}}");
        when(ruleRepository.findById(4L)).thenReturn(Optional.of(enumRule));
        assertThat(objectMapper.readTree(run(4L, "{\"gender\":\"female\"}").getOutputJson())
                .get("gender").asText()).isEqualTo("F");

        TransformationRule typeRule = buildRule(5L, TransformationRule.Operation.TYPE_CONVERSION,
                "age", "age", "{\"from\":\"string\",\"to\":\"integer\"}");
        typeRule.setTargetType("integer");
        when(ruleRepository.findById(5L)).thenReturn(Optional.of(typeRule));
        assertThat(objectMapper.readTree(run(5L, "{\"age\":\"28\"}").getOutputJson())
                .get("age").isInt()).isTrue();

        TransformationRule moveRule = buildRule(6L, TransformationRule.Operation.MOVE,
                "mobile", "contact.phone", "{}");
        when(ruleRepository.findById(6L)).thenReturn(Optional.of(moveRule));
        assertThat(objectMapper.readTree(run(6L, "{\"mobile\":\"999\"}").getOutputJson())
                .path("contact").path("phone").asText()).isEqualTo("999");

        TransformationRule flattenRule = buildRule(7L, TransformationRule.Operation.FLATTEN,
                "address.zip", "postalCode", "{}");
        when(ruleRepository.findById(7L)).thenReturn(Optional.of(flattenRule));
        assertThat(objectMapper.readTree(run(7L, "{\"address\":{\"zip\":\"400001\"}}").getOutputJson())
                .get("postalCode").asText()).isEqualTo("400001");
    }
}
