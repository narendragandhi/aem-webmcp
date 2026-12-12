package aemwebmcp.core.servlets;

import aemwebmcp.core.config.WebMCPConfiguration;
import aemwebmcp.core.services.WebMCPSettings;
import org.apache.sling.api.SlingHttpServletRequest;
import org.apache.sling.api.SlingHttpServletResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import javax.servlet.http.HttpSession;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CommerceCartServletTest {

    private CommerceCartServlet.Cart cart;

    @BeforeEach
    void setUp() {
        cart = new CommerceCartServlet.Cart();
    }

    @Test
    void testAddItem() {
        CommerceCartServlet.CartItem item = new CommerceCartServlet.CartItem(
            "prod-001", "Test Product", 9.99, 2
        );
        
        cart.addItem(item);
        
        assertEquals(1, cart.getItems().size());
        assertEquals(2, cart.getItemCount());
    }

    @Test
    void testAddDuplicateItem() {
        CommerceCartServlet.CartItem item1 = new CommerceCartServlet.CartItem(
            "prod-001", "Test Product", 9.99, 2
        );
        CommerceCartServlet.CartItem item2 = new CommerceCartServlet.CartItem(
            "prod-001", "Test Product", 9.99, 3
        );
        
        cart.addItem(item1);
        cart.addItem(item2);
        
        assertEquals(1, cart.getItems().size());
        assertEquals(5, cart.getItemCount()); // 2 + 3 = 5
    }

    @Test
    void testRemoveItem() {
        CommerceCartServlet.CartItem item = new CommerceCartServlet.CartItem(
            "prod-001", "Test Product", 9.99, 2
        );
        
        cart.addItem(item);
        cart.removeItem("prod-001");
        
        assertEquals(0, cart.getItems().size());
    }

    @Test
    void testUpdateQuantity() {
        CommerceCartServlet.CartItem item = new CommerceCartServlet.CartItem(
            "prod-001", "Test Product", 9.99, 2
        );
        
        cart.addItem(item);
        cart.updateQuantity("prod-001", 5);
        
        assertEquals(5, cart.getItemCount());
    }

    @Test
    void testClearCart() {
        cart.addItem(new CommerceCartServlet.CartItem("prod-001", "Product 1", 9.99, 1));
        cart.addItem(new CommerceCartServlet.CartItem("prod-002", "Product 2", 19.99, 1));
        
        cart.clear();
        
        assertEquals(0, cart.getItems().size());
    }

    @Test
    void testSubtotal() {
        cart.addItem(new CommerceCartServlet.CartItem("prod-001", "Product 1", 10.00, 2));
        cart.addItem(new CommerceCartServlet.CartItem("prod-002", "Product 2", 5.00, 3));
        
        assertEquals(35.0, cart.getSubtotal(), 0.01);
    }

    @Test
    void testItemCount() {
        cart.addItem(new CommerceCartServlet.CartItem("prod-001", "Product 1", 10.00, 2));
        cart.addItem(new CommerceCartServlet.CartItem("prod-002", "Product 2", 5.00, 3));
        
        assertEquals(5, cart.getItemCount());
    }

    @Test
    void testQuantityCapped() {
        CommerceCartServlet.CartItem item = new CommerceCartServlet.CartItem(
            "prod-001", "Test Product", 9.99, 150
        );
        
        cart.addItem(item);
        
        assertTrue(cart.getItemCount() <= 99);
    }

    @Test
    void testConcurrentAccess() throws InterruptedException {
        List<Thread> threads = new ArrayList<>();
        
        for (int i = 0; i < 10; i++) {
            final int id = i;
            Thread t = new Thread(() -> {
                cart.addItem(new CommerceCartServlet.CartItem(
                    "prod-" + id, "Product " + id, 10.00, 1
                ));
            });
            threads.add(t);
            t.start();
        }
        
        for (Thread t : threads) {
            t.join();
        }
        
        assertEquals(10, cart.getItems().size());
    }

    @Test
    void doGetDoesNotLeakLegacyCsrfTokenAndLabelsDemo() throws Exception {
        CommerceCartServlet servlet = new CommerceCartServlet();
        SlingHttpServletRequest req = mock(SlingHttpServletRequest.class);
        SlingHttpServletResponse resp = mock(SlingHttpServletResponse.class);
        HttpSession session = mock(HttpSession.class);
        when(session.getId()).thenReturn("cart-session-get");
        when(req.getSession(true)).thenReturn(session);
        when(req.getRemoteAddr()).thenReturn("127.0.0.10");
        StringWriter writer = new StringWriter();
        when(resp.getWriter()).thenReturn(new PrintWriter(writer));

        servlet.doGet(req, resp);

        String json = writer.toString();
        assertTrue(json.contains("\"demo\":true"));
        assertFalse(json.contains("csrfToken"));
    }

    @Test
    void doPostUsesServerSideDemoCatalogPriceWhenKnown() throws Exception {
        CommerceCartServlet servlet = new CommerceCartServlet();
        SlingHttpServletRequest req = mock(SlingHttpServletRequest.class);
        SlingHttpServletResponse resp = mock(SlingHttpServletResponse.class);
        HttpSession session = mock(HttpSession.class);
        when(session.getId()).thenReturn("cart-session-post");
        when(req.getSession(true)).thenReturn(session);
        when(req.getRemoteAddr()).thenReturn("127.0.0.11");
        when(req.getParameter("action")).thenReturn("add");
        when(req.getParameter("productId")).thenReturn("PROD-001");
        when(req.getParameter("productName")).thenReturn("Premium Wireless Headphones");
        when(req.getParameter("price")).thenReturn("0.01"); // Client tampering attempt
        when(req.getParameter("quantity")).thenReturn("2");
        StringWriter writer = new StringWriter();
        when(resp.getWriter()).thenReturn(new PrintWriter(writer));

        servlet.doPost(req, resp);

        String json = writer.toString();
        assertTrue(json.contains("\"demo\":true"));
        assertTrue(json.contains("\"subtotal\":599.98"), "Expected catalog price 299.99 * 2, got: " + json);
    }

    @Test
    void doPostFailsClosedWhenMockDisabled() throws Exception {
        CommerceCartServlet servlet = new CommerceCartServlet();
        WebMCPSettings settings = new WebMCPSettings();
        WebMCPConfiguration cfg = mock(WebMCPConfiguration.class);
        when(cfg.webmcp_enabled()).thenReturn(true);
        when(cfg.commerce_enabled()).thenReturn(true);
        when(cfg.commerce_mockData()).thenReturn(false);
        when(cfg.commerce_persistToJCR()).thenReturn(false);
        settings.configure(cfg);
        Field f = CommerceCartServlet.class.getDeclaredField("settings");
        f.setAccessible(true);
        f.set(servlet, settings);

        SlingHttpServletRequest req = mock(SlingHttpServletRequest.class);
        SlingHttpServletResponse resp = mock(SlingHttpServletResponse.class);
        StringWriter writer = new StringWriter();
        when(resp.getWriter()).thenReturn(new PrintWriter(writer));

        servlet.doPost(req, resp);

        verify(resp).setStatus(503);
        assertTrue(writer.toString().contains("Demo cart disabled"));
    }
}
