/*
 *  Licensed under the Apache License, Version 2.0 (the "License");
 */
package aemwebmcp.it.tests;

import com.adobe.cq.testing.client.CQClient;
import com.adobe.cq.testing.junit.rules.CQAuthorPublishClassRule;
import com.adobe.cq.testing.junit.rules.CQRule;
import org.apache.sling.testing.clients.ClientException;
import org.apache.sling.testing.clients.SlingHttpResponse;
import org.junit.BeforeClass;
import org.junit.ClassRule;
import org.junit.Rule;
import org.junit.Test;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Integration tests for WebMCP functionality against live AEM Author and Publish instances.
 */
public class WebMCPIntegrationTest {

    private static final String PAGE_PATH = "/content/aem-webmcp/us/en.html";
    private static final String CONTACT_PATH = "/content/aem-webmcp/us/en/contact.html";
    private static final String WEBMCP_CLIENTLIB = "/etc.clientlibs/aem-webmcp/clientlibs/clientlib-webmcp.js";
    private static final String BASE_CLIENTLIB = "/etc.clientlibs/aem-webmcp/clientlibs/clientlib-base.js";

    @ClassRule
    public static final CQAuthorPublishClassRule cqBaseClassRule = new CQAuthorPublishClassRule();

    @Rule
    public CQRule cqBaseRule = new CQRule(cqBaseClassRule.authorRule, cqBaseClassRule.publishRule);

    static CQClient adminAuthor;
    static CQClient adminPublish;

    @BeforeClass
    public static void beforeClass() throws ClientException {
        adminAuthor = cqBaseClassRule.authorRule.getAdminClient(CQClient.class);
        adminPublish = cqBaseClassRule.publishRule.getAdminClient(CQClient.class);
    }

    @Test
    public void testWebMCPClientLibraryLoaded() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(PAGE_PATH, 200);
        String content = response.getContent();
        assertTrue("WebMCP clientlib should be referenced on page",
                content.contains("aem-webmcp") && content.contains("webmcp-enabled"));
    }

    @Test
    public void testWebMCPJavaScriptPresent() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(WEBMCP_CLIENTLIB, 200);
        String content = response.getContent();
        assertTrue("WebMCP JavaScript should contain AEMWebMCPAutomator", content.contains("AEMWebMCPAutomator"));
        assertTrue("WebMCP JavaScript should contain component mappings", content.contains("componentMappings"));
        assertTrue("WebMCP JavaScript should contain input schema validator", content.contains("validateInput"));
    }

    @Test
    public void testWebMCPBaseClientLibrary() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(BASE_CLIENTLIB, 200);
        String content = response.getContent();
        assertTrue("WebMCP base JS should embed AEMWebMCPAutomator", content.contains("AEMWebMCPAutomator"));
    }

    @Test
    public void testWebMCPComponentsModelExists() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet("/content/aem-webmcp/us/en.model.json", 200);
        String content = response.getContent();
        assertNotNull("WebMCP model should return JSON", content);
    }

    @Test
    public void testWebMCPJsonLdHeadComponent() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(PAGE_PATH, 200);
        String content = response.getContent();
        assertTrue("Page should contain WebMCP JSON-LD script", content.contains("application/ld+json"));
        assertTrue("Page should contain webmcp-consent-required meta", content.contains("webmcp-consent-required"));
    }

    @Test
    public void testContactPageRendersFormContainer() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(CONTACT_PATH, 200);
        String content = response.getContent();
        assertTrue("Contact page should render form element", content.contains("<form"));
        assertTrue("Contact page should target form container resource", content.contains("contact-form"));
    }

    @Test
    public void testComponentMappingsPresentInClientlib() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(WEBMCP_CLIENTLIB, 200);
        String content = response.getContent();
        assertTrue("Search component should be mapped", content.contains("'search'") || content.contains("\"search\""));
        assertTrue("Navigation component should be mapped", content.contains("navigation"));
        assertTrue("Form component should be mapped", content.contains("form"));
        assertTrue("Accordion component should be mapped", content.contains("accordion"));
        assertTrue("Carousel component should be mapped", content.contains("carousel"));
        assertTrue("Breadcrumb component should be mapped", content.contains("breadcrumb"));
        assertTrue("Commerce components should be mapped", content.contains("shopping-cart"));
    }

    @Test
    public void testPublishInstanceWebMCP() throws ClientException {
        SlingHttpResponse response = adminPublish.doGet(PAGE_PATH, 200);
        String content = response.getContent();
        assertNotNull("Publish instance should return content", content);
        assertTrue("Publish instance should render WebMCP meta settings", content.contains("webmcp-enabled"));
    }

    @Test
    public void testWebMCPActionsAndConsentDeclared() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet(WEBMCP_CLIENTLIB, 200);
        String content = response.getContent();
        assertTrue("Should declare getComponents action", content.contains("getComponents"));
        assertTrue("Should declare getPageInfo action", content.contains("getPageInfo"));
        assertTrue("Should declare fillForm action", content.contains("fillForm"));
        assertTrue("Should declare submitForm action", content.contains("submitForm"));
        assertTrue("Should have WEBMCP_ENABLED flag", content.contains("WEBMCP_ENABLED"));
        assertTrue("Should have WEBMCP_CONSENT flag", content.contains("WEBMCP_CONSENT"));
        assertTrue("Should have canExposeAPI method", content.contains("canExposeAPI"));
        assertTrue("Should have debug panel", content.contains("webmcp-debug-panel"));
        assertTrue("Should have accessibility tree support", content.contains("getAccessibilityTree"));
        assertTrue("Should check for modelContext support", content.contains("modelContext"));
    }

    @Test
    public void testWebAIToolsEndpoint() throws ClientException {
        SlingHttpResponse response = adminAuthor.doGet("/content/aem-webmcp/us/en.webai-tools.json", 200);
        String content = response.getContent();
        assertTrue("WebAI tools endpoint should return JSON array or tools object", content.contains("getPageInfo"));
    }
}
