package aemwebmcp.core.servlets;

import org.apache.sling.api.SlingHttpServletRequest;
import org.apache.sling.api.SlingHttpServletResponse;
import org.apache.sling.jcr.api.SlingRepository;
import org.junit.jupiter.api.Test;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.Field;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class HealthCheckServletTest {

    @Test
    void returnsDeprecatedHealthResponseAndHeaders() throws Exception {
        HealthCheckServlet servlet = new HealthCheckServlet();
        SlingRepository repo = mock(SlingRepository.class);
        when(repo.getDescriptor("jcr.repository.name")).thenReturn("Apache Jackrabbit Oak");
        Field repoField = HealthCheckServlet.class.getDeclaredField("repository");
        repoField.setAccessible(true);
        repoField.set(servlet, repo);

        SlingHttpServletRequest req = mock(SlingHttpServletRequest.class);
        SlingHttpServletResponse resp = mock(SlingHttpServletResponse.class);
        StringWriter writer = new StringWriter();
        when(resp.getWriter()).thenReturn(new PrintWriter(writer));

        servlet.doGet(req, resp);

        verify(resp).setHeader("Deprecation", "true");
        verify(resp).setHeader("Cache-Control", "private, no-store");
        verify(resp).setStatus(200);
        String json = writer.toString();
        assertTrue(json.contains("\"deprecated\":true"));
        assertTrue(json.contains("\"overall\":\"UP\""));
    }

    @Test
    void returnsServiceUnavailableWhenJcrDown() throws Exception {
        HealthCheckServlet servlet = new HealthCheckServlet();
        SlingHttpServletRequest req = mock(SlingHttpServletRequest.class);
        SlingHttpServletResponse resp = mock(SlingHttpServletResponse.class);
        StringWriter writer = new StringWriter();
        when(resp.getWriter()).thenReturn(new PrintWriter(writer));

        servlet.doGet(req, resp);

        verify(resp).setStatus(503);
        assertTrue(writer.toString().contains("\"overall\":\"DEGRADED\""));
    }
}
