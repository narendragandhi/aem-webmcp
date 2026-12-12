package aemwebmcp.core.health;

import aemwebmcp.core.services.WebMCPSettings;
import org.apache.felix.hc.api.FormattingResultLog;
import org.apache.felix.hc.api.HealthCheck;
import org.apache.felix.hc.api.Result;
import org.apache.sling.jcr.api.SlingRepository;
import org.osgi.service.component.annotations.Component;
import org.osgi.service.component.annotations.Reference;
import org.osgi.service.component.annotations.ReferenceCardinality;
import org.osgi.service.component.annotations.ReferencePolicy;
import org.osgi.service.component.propertytypes.ServiceDescription;

import java.lang.management.ManagementFactory;
import java.lang.management.MemoryMXBean;
import java.lang.management.MemoryUsage;
import java.lang.management.ThreadMXBean;

/**
 * Tagged Apache Felix Health Check for AEM WebMCP platform diagnostics.
 * Replaces the legacy {@code .health.json} page selector for operational monitoring.
 */
@Component(
    service = HealthCheck.class,
    property = {
        HealthCheck.NAME + "=AEM WebMCP Health Check",
        HealthCheck.TAGS + "=webmcp",
        HealthCheck.MBEAN_NAME + "=webmcpHealthCheck"
    }
)
@ServiceDescription("AEM WebMCP Platform Health Check")
public class WebMCPHealthCheck implements HealthCheck {

    @Reference(cardinality = ReferenceCardinality.OPTIONAL, policy = ReferencePolicy.DYNAMIC)
    private volatile SlingRepository repository;

    @Reference(cardinality = ReferenceCardinality.OPTIONAL, policy = ReferencePolicy.DYNAMIC)
    private volatile WebMCPSettings settings;

    @Override
    public Result execute() {
        FormattingResultLog log = new FormattingResultLog();

        boolean jcrHealthy = checkJcr(log);
        checkSettings(log);
        checkJvmResources(log);

        if (!jcrHealthy) {
            log.critical("JCR repository is unavailable");
        }

        return new Result(log);
    }

    private boolean checkJcr(FormattingResultLog log) {
        try {
            SlingRepository repo = this.repository;
            if (repo == null) {
                log.warn("SlingRepository service reference is not bound");
                return false;
            }
            String name = repo.getDescriptor("jcr.repository.name");
            if (name != null && !name.isEmpty()) {
                log.info("JCR repository available: {}", name);
                return true;
            }
            log.warn("JCR repository descriptor jcr.repository.name returned null");
            return false;
        } catch (Exception e) {
            log.critical("JCR repository check failed: {}", e.getMessage());
            return false;
        }
    }

    private void checkSettings(FormattingResultLog log) {
        WebMCPSettings currentSettings = this.settings;
        if (currentSettings == null) {
            log.info("WebMCPSettings not bound; defaults active");
            return;
        }
        log.info("WebMCP enabled={}, debug={}, consentRequired={}",
                currentSettings.isEnabled(),
                currentSettings.isDebug(),
                currentSettings.isConsentRequired());
    }

    private void checkJvmResources(FormattingResultLog log) {
        MemoryMXBean memoryBean = ManagementFactory.getMemoryMXBean();
        MemoryUsage heap = memoryBean.getHeapMemoryUsage();
        long used = heap.getUsed();
        long max = heap.getMax();
        if (max > 0 && used >= max * 0.9) {
            log.warn("Heap usage is high: {} MB / {} MB", used / (1024 * 1024), max / (1024 * 1024));
        } else {
            log.debug("Heap usage: {} MB", used / (1024 * 1024));
        }

        ThreadMXBean threadBean = ManagementFactory.getThreadMXBean();
        int threads = threadBean.getThreadCount();
        if (threads >= 500) {
            log.warn("High live thread count: {}", threads);
        } else {
            log.debug("Live thread count: {}", threads);
        }
    }
}
