package aemwebmcp.core.health;

import aemwebmcp.core.services.WebMCPSettings;
import org.apache.felix.hc.api.Result;
import org.apache.sling.jcr.api.SlingRepository;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WebMCPHealthCheckTest {

    private static void inject(Object target, String fieldName, Object value) throws Exception {
        Field field = target.getClass().getDeclaredField(fieldName);
        field.setAccessible(true);
        field.set(target, value);
    }

    @Test
    void returnsOkWhenRepositoryAndDefaultsHealthy() throws Exception {
        WebMCPHealthCheck hc = new WebMCPHealthCheck();
        SlingRepository repo = mock(SlingRepository.class);
        when(repo.getDescriptor("jcr.repository.name")).thenReturn("Apache Jackrabbit Oak");
        inject(hc, "repository", repo);
        inject(hc, "settings", new WebMCPSettings());

        Result result = hc.execute();
        assertTrue(result.isOk());
        assertEquals(Result.Status.OK, result.getStatus());
    }

    @Test
    void returnsCriticalWhenRepositoryMissing() {
        WebMCPHealthCheck hc = new WebMCPHealthCheck();
        Result result = hc.execute();
        assertFalse(result.isOk());
        assertEquals(Result.Status.CRITICAL, result.getStatus());
    }

    @Test
    void returnsCriticalWhenRepositoryThrows() throws Exception {
        WebMCPHealthCheck hc = new WebMCPHealthCheck();
        SlingRepository repo = mock(SlingRepository.class);
        when(repo.getDescriptor("jcr.repository.name")).thenThrow(new RuntimeException("boom"));
        inject(hc, "repository", repo);

        Result result = hc.execute();
        assertFalse(result.isOk());
        assertEquals(Result.Status.CRITICAL, result.getStatus());
    }
}
