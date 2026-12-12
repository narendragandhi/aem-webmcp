/**
 * AEM WebMCP ↔ SLICC browser bridge.
 *
 * This is deliberately a small, optional adapter. SLICC can inspect the
 * current page and call this API from its browser runtime without needing a
 * server-side MCP endpoint or access to AEM credentials.
 *
 * Security properties:
 * - Only tools registered by AEM WebMCP can be invoked.
 * - Tool execution is delegated to the original WebMCP execute callback.
 * - State-changing tools retain WebMCP's native/page consent gate.
 * - Tool metadata returned to the agent never includes execute callbacks.
 */
(function (window) {
    'use strict';

    var BRIDGE_VERSION = '1.0.0';
    var DEFAULT_TIMEOUT_MS = 10000;
    var FALLBACK_TOOLS = [
        { name: 'getPageInfo', title: 'Get Page Info', description: 'Get current page information', readOnly: true, inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
        { name: 'getComponents', title: 'Get Components', description: 'Get interactive components on the page', readOnly: true, inputSchema: { type: 'object', properties: { category: { type: 'string', minLength: 1, maxLength: 64 } }, additionalProperties: false } },
        { name: 'findComponent', title: 'Find Component', description: 'Find a component by action type', readOnly: true, inputSchema: { type: 'object', required: ['type'], properties: { type: { type: 'string', minLength: 1, maxLength: 64 }, index: { type: 'integer', minimum: 0, maximum: 500 } }, additionalProperties: false } },
        { name: 'getFormFields', title: 'Get Form Fields', description: 'Get fields in a form', readOnly: true, inputSchema: { type: 'object', required: ['selector'], properties: { selector: { type: 'string', minLength: 1, maxLength: 256 } }, additionalProperties: false } },
        { name: 'getElementInfo', title: 'Get Element Info', description: 'Get information about an element', readOnly: true, inputSchema: { type: 'object', required: ['selector'], properties: { selector: { type: 'string', minLength: 1, maxLength: 256 } }, additionalProperties: false } },
        { name: 'getAccessibilityTree', title: 'Get Accessibility Tree', description: 'Get the page accessibility tree', readOnly: true, inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
        { name: 'search', title: 'Search', description: 'Perform a site search', readOnly: true, inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', minLength: 1, maxLength: 200 } }, additionalProperties: false } },
        { name: 'fillForm', title: 'Fill Form', description: 'Fill a form field', readOnly: false, inputSchema: { type: 'object', required: ['selector', 'value'], properties: { selector: { type: 'string', minLength: 1, maxLength: 256 }, value: { type: 'string', maxLength: 5000 } }, additionalProperties: false } },
        { name: 'submitForm', title: 'Submit Form', description: 'Submit a form', readOnly: false, inputSchema: { type: 'object', required: ['selector'], properties: { selector: { type: 'string', minLength: 1, maxLength: 256 } }, additionalProperties: false } },
        { name: 'clickElement', title: 'Click Element', description: 'Click an element', readOnly: false, inputSchema: { type: 'object', required: ['selector'], properties: { selector: { type: 'string', minLength: 1, maxLength: 256 } }, additionalProperties: false } },
        { name: 'addToCart', title: 'Add to Cart', description: 'Add a product to the cart', readOnly: false, inputSchema: { type: 'object', required: ['productSelector'], properties: { productSelector: { type: 'string', minLength: 1, maxLength: 256 }, quantity: { type: 'integer', minimum: 1, maximum: 99 } }, additionalProperties: false } },
        { name: 'navigate', title: 'Navigate', description: 'Navigate to a URL', readOnly: false, inputSchema: { type: 'object', required: ['url'], properties: { url: { type: 'string', format: 'url', minLength: 1, maxLength: 2048 } }, additionalProperties: false } }
    ];

    function getAutomator() {
        return window.AEMWebMCPAutomator || null;
    }

    function errorResult(message) {
        return {
            content: [{
                type: 'text',
                text: JSON.stringify({ success: false, error: message })
            }],
            isError: true
        };
    }

    function sanitizeTool(tool) {
        return {
            name: tool.name,
            title: tool.title,
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: tool.annotations
        };
    }

    function fallbackTools() {
        return FALLBACK_TOOLS.map(function (definition) {
            return {
                name: definition.name,
                title: definition.title,
                description: definition.description,
                inputSchema: definition.inputSchema || { type: 'object', properties: {} },
                annotations: { readOnlyHint: definition.readOnly }
            };
        });
    }

    function validateToolInput(automator, schema, params) {
        if (!schema || typeof schema !== 'object') return { valid: true };
        if (automator && typeof automator.validateInput === 'function') {
            return automator.validateInput(params, schema);
        }
        return { valid: true };
    }

    function contentResult(value) {
        return {
            content: [{
                type: 'text',
                text: typeof value === 'string' ? value : JSON.stringify(value)
            }]
        };
    }

    var bridge = {
        version: BRIDGE_VERSION,

        isReady: function () {
            var automator = getAutomator();
            return !!(
                (automator && automator._registeredTools && automator._registeredTools.size > 0) ||
                (window.AEMWebMCP && typeof window.AEMWebMCP.getPageInfo === 'function')
            );
        },

        ready: function (timeoutMs) {
            var timeout = typeof timeoutMs === 'number' ? timeoutMs : DEFAULT_TIMEOUT_MS;
            var started = Date.now();

            return new Promise(function (resolve, reject) {
                function check() {
                    if (bridge.isReady()) {
                        resolve(bridge.listTools());
                        return;
                    }
                    if (Date.now() - started >= timeout) {
                        reject(new Error('AEM WebMCP tools were not registered before the timeout'));
                        return;
                    }
                    window.setTimeout(check, 50);
                }
                check();
            });
        },

        listTools: function () {
            var automator = getAutomator();
            if (!automator || !automator._registeredTools) return [];

            var tools = [];
            automator._registeredTools.forEach(function (entry) {
                if (entry && entry.tool) tools.push(sanitizeTool(entry.tool));
            });
            return tools.length ? tools : fallbackTools();
        },

        callTool: async function (name, input, options) {
            var automator = getAutomator();
            if (!automator || !automator._registeredTools) {
                return errorResult('AEM WebMCP is not available on this page');
            }

            if (typeof name !== 'string' || !name) {
                return errorResult('A tool name is required');
            }

            var params = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
            if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
                return errorResult('Tool input must be an object');
            }

            var entry = automator._registeredTools.get(name);
            if (entry && entry.tool && typeof entry.tool.execute === 'function') {
                var check = validateToolInput(automator, entry.tool.inputSchema, params);
                if (!check.valid) {
                    return errorResult(check.error || 'Invalid tool arguments');
                }
                try {
                    var result = options ? await entry.tool.execute(params, options) : await entry.tool.execute(params);
                    return result && Array.isArray(result.content) ? result : contentResult(result);
                } catch (error) {
                    return errorResult(String(error && error.message ? error.message : error));
                }
            }

            // Native WebMCP is not available in every browser. Fall back to
            // the public AEMWebMCP API, whose wrappers retain consent checks.
            var api = window.AEMWebMCP;
            if (!api || typeof api[name] !== 'function') {
                return errorResult('Unknown AEM WebMCP tool: ' + name);
            }

            var fallbackDef = FALLBACK_TOOLS.find(function (t) { return t.name === name; });
            if (fallbackDef) {
                var fallbackCheck = validateToolInput(automator, fallbackDef.inputSchema, params);
                if (!fallbackCheck.valid) {
                    return errorResult(fallbackCheck.error || 'Invalid tool arguments');
                }
            }

            try {
                var value;
                if (name === 'navigate') value = api[name](params.url);
                else if (name === 'addToCart') value = api[name](params.productSelector, params.quantity);
                else if (name === 'interact') value = api[name](params.selector, params.action, params.options);
                else value = api[name](params);
                return contentResult(await value);
            } catch (fallbackError) {
                return errorResult(String(fallbackError && fallbackError.message ? fallbackError.message : fallbackError));
            }
        },

        invoke: function (name, input, options) {
            return bridge.callTool(name, input, options);
        }
    };

    window.AEMWebMCPSlicc = bridge;
})(window);
