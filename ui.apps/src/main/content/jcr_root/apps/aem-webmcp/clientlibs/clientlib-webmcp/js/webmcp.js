/**
 * AEM WebMCP Auto-Enhancer — Core Module
 *
 * WebMCP adapter targeting the current W3C WebMCP CG draft; see docs/COMPATIBILITY.md.
 * Uses registerTool() / getTools() / ontoolchange only.
 * (provideContext removed from spec March 2026)
 * Supports the Chrome 156 `debugging` annotation.
 *
 * Depends on: webmcp-config.js (component mappings, tool lists)
 *             webmcp-helpers.js (DOM helpers, enrichment)
 *
 * Version: 2.1.0
 */

(function (document, window) {
    'use strict';

    var A = window.AEMWebMCPAutomator || {};
    function pageSetting(name) {
        var element = document.querySelector('meta[name="webmcp-' + name + '"]');
        return element ? element.content : null;
    }

    A.version = '2.1.0';
    A.debug = window.WEBMCP_DEBUG || pageSetting('debug') === 'true';
    A.enabled = window.WEBMCP_ENABLED !== false && pageSetting('enabled') !== 'false';
    A.consentGiven = window.WEBMCP_CONSENT === true || pageSetting('consent-required') === 'false';

    /** Internal registry of currently registered tool names. */
    A._registeredTools = new Map();

    /** Health: tracks registration outcomes for observability. */
    A._health = { registered: 0, failed: 0, skipped: 0, lastError: null };

    // ==================== MODEL CONTEXT ACCESSOR ====================
    // Spec §4.1: modelContext lives on Document.
    // Chrome/Edge origin trials ship it on Navigator — try both.

    A._getModelContext = function () {
        return (typeof document !== 'undefined' && document.modelContext) ||
               (typeof navigator !== 'undefined' && navigator.modelContext) ||
               null;
    };

    // ==================== TOOL NAME & INPUT VALIDATION ====================

    A._isValidToolName = function (name) {
        return typeof name === 'string' &&
               name.length >= 1 &&
               name.length <= 128 &&
               /^[a-zA-Z0-9_\-.]+$/.test(name);
    };

    A.isSafeUrl = function (url) {
        if (typeof url !== 'string') return false;
        var trimmed = url.trim();
        if (!trimmed) return false;
        if (/^(javascript|data|vbscript):/i.test(trimmed)) return false;
        if (trimmed.startsWith('//')) return false;
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
            return /^https?:/i.test(trimmed);
        }
        return true;
    };

    A._matchesSchemaType = function (value, expectedType) {
        if (Array.isArray(expectedType)) {
            return expectedType.some(function (t) { return A._matchesSchemaType(value, t); });
        }
        switch (expectedType) {
        case 'string': return typeof value === 'string';
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'integer': return typeof value === 'number' && Number.isInteger(value);
        case 'boolean': return typeof value === 'boolean';
        case 'array': return Array.isArray(value);
        case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
        case 'null': return value === null;
        default: return true;
        }
    };

    /**
     * Validate a value against a JSON Schema subset (types, required, bounds,
     * enum, pattern, format, nested objects/arrays, and additionalProperties).
     *
     * @param {*} value Candidate input value.
     * @param {Object} schema JSON Schema object.
     * @param {string} [path='$'] Path prefix for error messages.
     * @returns {{valid: boolean, errors: string[], error: string|null}}
     */
    A.validateInput = function (value, schema, path) {
        var errors = [];
        var loc = path || '$';
        if (!schema || typeof schema !== 'object') {
            return { valid: true, errors: errors, error: null };
        }

        if (schema.type && !A._matchesSchemaType(value, schema.type)) {
            errors.push(loc + ' must be of type ' + (Array.isArray(schema.type) ? schema.type.join('|') : schema.type));
            return { valid: false, errors: errors, error: errors[0] };
        }

        if (Array.isArray(schema.enum) && schema.enum.indexOf(value) === -1) {
            errors.push(loc + ' must be one of: ' + schema.enum.join(', '));
        }

        if (typeof value === 'string') {
            if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
                errors.push(loc + ' length must be >= ' + schema.minLength);
            }
            if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
                errors.push(loc + ' length must be <= ' + schema.maxLength);
            }
            if (typeof schema.pattern === 'string') {
                try {
                    if (!new RegExp(schema.pattern).test(value)) {
                        errors.push(loc + ' does not match required pattern');
                    }
                } catch (e) { /* ignore malformed pattern */ }
            }
            if (schema.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
                errors.push(loc + ' must be a valid email address');
            }
            if ((schema.format === 'uri' || schema.format === 'url') && !A.isSafeUrl(value)) {
                errors.push(loc + ' must be a safe http(s) or relative URL');
            }
        }

        if (typeof value === 'number') {
            if (typeof schema.minimum === 'number' && value < schema.minimum) {
                errors.push(loc + ' must be >= ' + schema.minimum);
            }
            if (typeof schema.maximum === 'number' && value > schema.maximum) {
                errors.push(loc + ' must be <= ' + schema.maximum);
            }
            if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) {
                errors.push(loc + ' must be > ' + schema.exclusiveMinimum);
            }
            if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) {
                errors.push(loc + ' must be < ' + schema.exclusiveMaximum);
            }
        }

        if (Array.isArray(value)) {
            if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
                errors.push(loc + ' must contain at least ' + schema.minItems + ' item(s)');
            }
            if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
                errors.push(loc + ' must contain at most ' + schema.maxItems + ' item(s)');
            }
            if (schema.items && typeof schema.items === 'object') {
                value.forEach(function (item, index) {
                    var itemResult = A.validateInput(item, schema.items, loc + '[' + index + ']');
                    if (!itemResult.valid) {
                        Array.prototype.push.apply(errors, itemResult.errors);
                    }
                });
            }
        }

        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            var props = schema.properties || {};
            if (Array.isArray(schema.required)) {
                schema.required.forEach(function (reqKey) {
                    if (!Object.prototype.hasOwnProperty.call(value, reqKey) || value[reqKey] === undefined) {
                        errors.push(loc + '.' + reqKey + ' is required');
                    }
                });
            }
            if (schema.additionalProperties === false) {
                Object.keys(value).forEach(function (key) {
                    if (!Object.prototype.hasOwnProperty.call(props, key)) {
                        errors.push('Unknown argument: ' + loc + '.' + key);
                    }
                });
            }
            Object.keys(props).forEach(function (key) {
                if (Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined) {
                    var propResult = A.validateInput(value[key], props[key], loc + '.' + key);
                    if (!propResult.valid) {
                        Array.prototype.push.apply(errors, propResult.errors);
                    }
                }
            });
        }

        return { valid: errors.length === 0, errors: errors, error: errors.length ? errors[0] : null };
    };

    // ==================== SCHEMA CONVERSION ====================

    A.toInputSchema = function (parameters) {
        var properties = {};
        var required = [];
        Object.entries(parameters || {}).forEach(function (entry) {
            var key = entry[0], def = entry[1];
            properties[key] = Object.assign({ type: 'string', description: '' }, def);
            if (def.required === true) required.push(key);
            if (typeof def.required === 'boolean') delete properties[key].required;
        });
        var schema = { type: 'object', properties: properties };
        if (required.length) schema.required = required;
        return schema;
    };

    A.toModelContextTool = function (id, action) {
        var readOnly = action.annotations && typeof action.annotations.readOnlyHint === 'boolean'
            ? action.annotations.readOnlyHint : A.READ_ONLY_TOOLS.indexOf(id) !== -1;
        var untrusted = A.UNTRUSTED_TOOLS.indexOf(id) !== -1;
        var debugging = action.annotations && typeof action.annotations.debugging === 'boolean'
            ? action.annotations.debugging : false;
        var inputSchema = action.inputSchema || A.toInputSchema(action.parameters);
        if (action.strictSchema && inputSchema && typeof inputSchema.additionalProperties === 'undefined') {
            inputSchema.additionalProperties = false;
        }
        return {
            name: id,
            title: action.name,
            description: action.description,
            inputSchema: inputSchema,
            annotations: Object.assign({ readOnlyHint: readOnly, untrustedContentHint: untrusted,
                consequentialHint: id === 'submitForm', debugging: debugging }, action.annotations),
            execute: async function (input, options) {
                options = options || {};
                A.throwIfAborted(options.signal);
                if (!A.enabled) throw new Error('WebMCP is disabled');
                if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Tool input must be an object');
                var validation = A.validateInput(input, inputSchema);
                if (!validation.valid) {
                    return { success: false, error: validation.error, validationErrors: validation.errors };
                }
                if (!readOnly) {
                    var allowed = await A.ensureAgentConsent();
                    if (!allowed) {
                        return { success: false, error: 'User consent required. Use the page approval controls, then retry.' };
                    }
                }
                A.throwIfAborted(options.signal);
                return action.execute(input, options);
            }
        };
    };

    // ==================== CONSENT ====================

    A.canExposeAPI = function () {
        if (A.consentGiven) return true;
        if (window.WEBMCP_AUTO_CONSENT === true) {
            A.consentGiven = true;
            return true;
        }
        return false;
    };

    A.ensureAgentConsent = async function () {
        if (A.canExposeAPI() || window.WEBMCP_CONSENT === true || window.AEM_WEBMCP_CONSENT === true ||
                (window.AEMWebMCP && window.AEMWebMCP.consented)) {
            A.consentGiven = true;
            return true;
        }
        if (window.AEMWebMCP) window.AEMWebMCP._showConsentUI();
        return false;
    };

    A.throwIfAborted = function (signal) {
        if (signal && signal.aborted) throw signal.reason || new DOMException('Operation canceled', 'AbortError');
    };

    // Application confirmation, not a WebMCP browser API. Never latches approval.
    A.confirmAction = function (message, signal) {
        A.throwIfAborted(signal);
        return new Promise(function (resolve, reject) {
            var previousFocus = document.activeElement;
            var dialog = document.createElement('dialog');
            dialog.setAttribute('aria-label', 'Confirm form submission');
            var text = document.createElement('p');
            text.textContent = message;
            var cancel = document.createElement('button');
            cancel.textContent = 'Cancel';
            var confirm = document.createElement('button');
            confirm.textContent = 'Submit request';
            dialog.append(text, cancel, confirm);
            document.body.appendChild(dialog);
            function finish(approved, error) {
                if (signal) signal.removeEventListener('abort', abort);
                dialog.remove();
                if (previousFocus && previousFocus.isConnected) previousFocus.focus();
                if (error) reject(error); else resolve(approved);
            }
            function abort() { finish(false, signal.reason || new DOMException('Operation canceled', 'AbortError')); }
            cancel.onclick = function () { finish(false); };
            confirm.onclick = function () { finish(true); };
            dialog.addEventListener('cancel', function (event) { event.preventDefault(); finish(false); });
            if (signal) signal.addEventListener('abort', abort, { once: true });
            dialog.showModal();
            cancel.focus();
        });
    };

    // ==================== TOOL REGISTRATION ====================

    /**
     * Register tools with the browser's ModelContext (spec §4.2).
     * Each tool gets its own AbortController for clean teardown.
     *
     * Health stats are available on A._health:
     *   { registered, failed, skipped, lastError }
     */
    A.registerNativeTools = function (actions) {
        var mc = A._getModelContext();
        if (!mc) return;

        var tools = Object.entries(actions).map(function (entry) {
            return A.toModelContextTool(entry[0], entry[1]);
        });

        tools.forEach(function (tool) {
            if (!A._isValidToolName(tool.name)) {
                A.debug && console.warn('[WebMCP] Skipping tool with invalid name:', tool.name);
                A._health.skipped++;
                return;
            }

            if (A._registeredTools.has(tool.name)) {
                A.unregisterTool(tool.name);
            }

            try {
                if (typeof mc.registerTool === 'function') {
                    var controller = new AbortController();
                    A._registeredTools.set(tool.name, { tool: tool, controller: controller });
                    Promise.resolve(mc.registerTool(tool, { signal: controller.signal }))
                        .then(function () {
                            if (!controller.signal.aborted) {
                                A._health.registered++;
                                A.debug && console.log('[WebMCP] Registered tool:', tool.name);
                            }
                        })
                        .catch(function (e) {
                            if (A._registeredTools.get(tool.name)?.controller === controller) {
                                A._registeredTools.delete(tool.name);
                            }
                            A._health.failed++;
                            A._health.lastError = { tool: tool.name, error: String(e) };
                            A.debug && console.warn('[WebMCP] registerTool failed for', tool.name, ':', e);
                        });
                } else if (typeof mc.register === 'function') {
                    mc.register([tool]);
                    A._registeredTools.set(tool.name, { tool: tool, controller: null });
                    A._health.registered++;
                } else if (typeof mc.declareAction === 'function') {
                    mc.declareAction({ id: tool.name, name: tool.title, description: tool.description, parameters: tool.inputSchema.properties });
                    A._registeredTools.set(tool.name, { tool: tool, controller: null });
                    A._health.registered++;
                }
            } catch (e) {
                A._registeredTools.delete(tool.name);
                A._health.failed++;
                A._health.lastError = { tool: tool.name, error: String(e) };
                A.debug && console.warn('[WebMCP] Native tool registration failed:', e);
            }
        });

        A.debug && console.log('[WebMCP] Registered', A._health.registered, 'tools,', A._health.failed, 'failed,', A._health.skipped, 'skipped');
    };

    /**
     * Register a tool at runtime (used by component agents).
     * Returns { tool, unregister } where unregister() tears down the AbortController.
     */
    A.registerTool = function (definition, handler) {
        var action = {
            name: definition.title || definition.name,
            description: definition.description,
            parameters: definition.parameters,
            inputSchema: definition.inputSchema,
            annotations: definition.annotations,
            execute: handler
        };
        var tool = A.toModelContextTool(definition.name, action);
        if (definition.inputSchema) tool.inputSchema = definition.inputSchema;

        if (!A._isValidToolName(tool.name)) {
            A.debug && console.warn('[WebMCP] Cannot register tool with invalid name:', tool.name);
            return null;
        }

        var mc = A._getModelContext();
        var unregister = function () {};

        if (mc && A.enabled) {
            try {
                if (typeof mc.registerTool === 'function') {
                    var controller = new AbortController();
                    Promise.resolve(mc.registerTool(tool, { signal: controller.signal, exposedTo: definition.exposedTo || [] })).then(function () {
                        if (!controller.signal.aborted) A._registeredTools.set(tool.name, { tool: tool, controller: controller });
                    }).catch(function (e) {
                        A.debug && console.warn('[WebMCP] Could not register tool:', definition.name, e);
                    });
                    unregister = function () { controller.abort(); A._registeredTools.delete(tool.name); };
                } else if (typeof mc.register === 'function') {
                    mc.register([tool]);
                    A._registeredTools.set(tool.name, { tool: tool, controller: null });
                    unregister = function () { try { mc.unregisterTool && mc.unregisterTool(tool.name); } catch (e) {} A._registeredTools.delete(tool.name); };
                }
            } catch (e) {
                A.debug && console.warn('[WebMCP] Could not register tool:', definition.name, e);
            }
        }

        return { tool: tool, unregister: unregister };
    };

    /**
     * Retrieve currently registered tools (spec §4.2.3).
     * Delegates to native getTools() when available; falls back to internal map.
     */
    A.getTools = async function (options) {
        var mc = A._getModelContext();
        if (mc && typeof mc.getTools === 'function') {
            return mc.getTools(options || {});
        }
        var result = [];
        A._registeredTools.forEach(function (entry) {
            result.push({
                name: entry.tool.name,
                title: entry.tool.title,
                description: entry.tool.description,
                inputSchema: entry.tool.inputSchema,
                annotations: entry.tool.annotations
            });
        });
        return result;
    };

    /**
     * Unregister a tool by name.
     * Uses AbortController when available; otherwise calls native unregisterTool.
     */
    A.unregisterTool = function (name) {
        var entry = A._registeredTools.get(name);
        if (!entry) return;

        if (entry.controller) {
            entry.controller.abort();
        } else {
            var mc = A._getModelContext();
            if (mc && typeof mc.unregisterTool === 'function') {
                mc.unregisterTool(name);
            }
        }
        A._registeredTools.delete(name);
        A.debug && console.log('[WebMCP] Unregistered tool:', name);
    };

    A._managedActionDefs = null;
    A._lifecycleObserver = null;

    A._isActionRelevant = function (action) {
        if (!action || typeof action.isRelevant !== 'function') return true;
        try { return !!action.isRelevant(); } catch (e) { return false; }
    };

    /**
     * Synchronize registered generic page tools with components currently in the DOM.
     * Registers newly relevant tools and unregisters tools whose components disappeared.
     */
    A.syncPageTools = function () {
        if (!A._managedActionDefs || !A.enabled) return;
        var toRegister = {};
        Object.entries(A._managedActionDefs).forEach(function (entry) {
            var id = entry[0], action = entry[1];
            var relevant = A._isActionRelevant(action);
            var registered = A._registeredTools.has(id);
            if (relevant && !registered) {
                toRegister[id] = action;
            } else if (!relevant && registered) {
                A.unregisterTool(id);
            }
        });
        if (Object.keys(toRegister).length > 0) {
            A.registerNativeTools(toRegister);
        }
    };

    A.startLifecycleObserver = function () {
        if (A._lifecycleObserver || typeof MutationObserver === 'undefined' || !document.body) return;
        var pending = false;
        A._lifecycleObserver = new MutationObserver(function () {
            if (pending) return;
            pending = true;
            Promise.resolve().then(function () {
                pending = false;
                A.syncPageTools();
            });
        });
        A._lifecycleObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-webmcp-action', 'data-webmcp-disabled'] });
    };

    A.stopLifecycleObserver = function () {
        if (A._lifecycleObserver) {
            A._lifecycleObserver.disconnect();
            A._lifecycleObserver = null;
        }
    };

    // ==================== API SUPPORT ====================

    A.isWebMCPSupported = function () {
        return A._getModelContext() !== null;
    };

    /**
     * Build the window.AEMWebMCP global with consent-gated action wrappers
     * and the consent UI (Shadow DOM bar).
     */
    A.exposeWebMCPAPI = function () {
        var self = A;

        function hasActiveElement(selector) {
            var matches = document.querySelectorAll(selector);
            for (var i = 0; i < matches.length; i++) {
                if (!self.isExcluded(matches[i])) return true;
            }
            return false;
        }

        // Action definitions with strict schemas and page-relevance predicates
        var actions = {
            getPageInfo: { strictSchema: true, name: 'Get Page Info', description: 'Get current page information including title, URL, and component count', execute: function () { return self.getPageInfo(); } },
            getComponents: { strictSchema: true, name: 'Get Components', description: 'Get all interactive components on the page', parameters: { category: { type: 'string', minLength: 1, maxLength: 64, description: 'Filter by category' } }, execute: function (params) { return self.getAllComponents(params && params.category); } },
            findComponent: { strictSchema: true, name: 'Find Component', description: 'Find a component by action type', parameters: { type: { type: 'string', required: true, minLength: 1, maxLength: 64, description: 'Component action type (e.g., search, form, accordion)' }, index: { type: 'integer', minimum: 0, maximum: 500, description: 'Index if multiple components of same type' } }, execute: function (params) { return self.findComponent(params && params.type, (params && params.index) || 0); } },
            findComponentsByCategory: { strictSchema: true, name: 'Find Components By Category', description: 'Find all components in a category', parameters: { category: { type: 'string', required: true, enum: ['commerce', 'navigation', 'content', 'layout', 'form', 'media', 'experience', 'search', 'social', 'general'], description: 'Component category' } }, execute: function (params) { return self.getAllComponents(params && params.category); } },
            interactComponent: {
                strictSchema: true,
                name: 'Interact with Component',
                description: 'Perform an action on a component',
                parameters: {
                    selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector of the component' },
                    action: { type: 'string', required: true, minLength: 1, maxLength: 64, description: 'Action to perform (click, expand, collapse, select-tab, next, prev, etc.)' },
                    options: { type: 'object', additionalProperties: false, properties: { index: { type: 'integer', minimum: 0, maximum: 500 }, value: { type: 'string', maxLength: 500 } }, description: 'Additional options (e.g., { index: 0 })' }
                },
                execute: function (params) { return self.interactComponent(params && params.selector, params && params.action, params && params.options); }
            },
            fillForm: { strictSchema: true, isRelevant: function () { return hasActiveElement('form, [data-webmcp-action="form"]'); }, name: 'Fill Form Field', description: 'Fill a form field with a value', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for input' }, value: { type: 'string', required: true, maxLength: 5000, description: 'Value to fill' } }, execute: function (params, options) { return self.fillFormField(params && params.selector, params && params.value, options); } },
            submitForm: { strictSchema: true, isRelevant: function () { return hasActiveElement('form, [data-webmcp-action="form"]'); }, name: 'Submit Form', description: 'Validate a form and ask the user to confirm submission. Returns submitted, not delivery success.', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for form' } }, execute: function (params, options) { return self.submitForm(params && params.selector, options); } },
            getFormFields: { strictSchema: true, isRelevant: function () { return hasActiveElement('form, [data-webmcp-action="form"]'); }, name: 'Get Form Fields', description: 'Get all fields in a form', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for form' } }, execute: function (params) { return self.getFormFields(params && params.selector); } },
            navigate: {
                strictSchema: true,
                name: 'Navigate',
                description: 'Navigate to a safe http(s) or relative URL',
                parameters: { url: { type: 'string', required: true, format: 'url', minLength: 1, maxLength: 2048, description: 'Target URL' } },
                execute: function (params) {
                    if (!self.isSafeUrl(params && params.url)) {
                        return { success: false, error: 'Unsafe or invalid URL' };
                    }
                    window.location.href = params.url;
                    return { success: true, url: params.url };
                }
            },
            clickElement: { strictSchema: true, name: 'Click Element', description: 'Click an element by selector', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'click'); } },
            search: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="search"], input[type="search"], input[name="q"], input[name="search"]'); }, name: 'Search', description: 'Perform a site search', parameters: { query: { type: 'string', required: true, minLength: 1, maxLength: 200, description: 'Search query' } }, execute: function (params) { return self.performSearch(params && params.query); } },
            getSearchResults: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="search"], .search-results, .search-result, [data-search-result]'); }, name: 'Get Search Results', description: 'Get current search results if available', execute: function () { return self.getSearchResults(); } },
            addToCart: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="product"], [data-webmcp-action="shopping-cart"], .product, .cart-item, [data-add-to-cart]'); }, name: 'Add to Cart', description: 'Add a product to shopping cart', parameters: { productSelector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for product' }, quantity: { type: 'integer', minimum: 1, maximum: 99, description: 'Quantity to add' } }, execute: function (params) { return self.addToCart(params && params.productSelector, (params && params.quantity) || 1); } },
            updateCartQuantity: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="shopping-cart"], .cart-item'); }, name: 'Update Cart Quantity', description: 'Update item quantity in cart', parameters: { itemSelector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for cart item' }, quantity: { type: 'integer', required: true, minimum: 1, maximum: 99, description: 'New quantity' } }, execute: function (params) { return self.updateCartQuantity(params && params.itemSelector, params && params.quantity); } },
            expandAccordion: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="accordion"], .accordion, .cmp-accordion'); }, name: 'Expand Accordion', description: 'Expand an accordion item', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for accordion' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'expand'); } },
            collapseAccordion: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="accordion"], .accordion, .cmp-accordion'); }, name: 'Collapse Accordion', description: 'Collapse an accordion item', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for accordion' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'collapse'); } },
            selectTab: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="tabs"], .tabs, .cmp-tabs, [role="tablist"]'); }, name: 'Select Tab', description: 'Switch to a specific tab', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for tabs' }, index: { type: 'integer', minimum: 0, maximum: 100, description: 'Tab index (0-based)' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'select-tab', { index: (params && params.index) || 0 }); } },
            carouselNext: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="carousel"], .carousel, .cmp-carousel'); }, name: 'Carousel Next', description: 'Go to next slide in carousel', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for carousel' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'next'); } },
            carouselPrev: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="carousel"], .carousel, .cmp-carousel'); }, name: 'Carousel Previous', description: 'Go to previous slide in carousel', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for carousel' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'prev'); } },
            goToSlide: { strictSchema: true, isRelevant: function () { return hasActiveElement('[data-webmcp-action="carousel"], .carousel, .cmp-carousel'); }, name: 'Go To Slide', description: 'Jump to specific carousel slide', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector for carousel' }, index: { type: 'integer', minimum: 0, maximum: 100, description: 'Slide index (0-based)' } }, execute: function (params) { return self.interactComponent(params && params.selector, 'go-to-slide', { index: (params && params.index) || 0 }); } },
            getElementInfo: { strictSchema: true, name: 'Get Element Info', description: 'Get detailed information about an element', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector' } }, execute: function (params) { return self.getElementInfo(params && params.selector); } },
            waitForElement: { strictSchema: true, name: 'Wait For Element', description: 'Wait for an element to appear', parameters: { selector: { type: 'string', required: true, minLength: 1, maxLength: 256, description: 'CSS selector' }, timeout: { type: 'integer', minimum: 0, maximum: 60000, description: 'Timeout in ms (default: 5000)' } }, execute: function (params, options) { return self.waitForElement(params && params.selector, (params && params.timeout) || 5000, options); } },
            getPageScreenshot: { strictSchema: true, name: 'Get Page Screenshot', description: 'Get base64 screenshot of page (for vision-enabled agents)', execute: function () { return self.getPageScreenshot(); } },
            getAccessibilityTree: { strictSchema: true, name: 'Get Accessibility Tree', description: 'Get accessibility tree for screen reader/AI', execute: function () { return self.getAccessibilityTree(); } },
            speakText: { strictSchema: true, name: 'Speak Text', description: 'Read text aloud using speech synthesis', parameters: { text: { type: 'string', required: true, minLength: 1, maxLength: 2000, description: 'Text to speak' } }, execute: function (params) { self.speakText(params && params.text); return { success: true }; } }
        };

        self._managedActionDefs = actions;
        // Register page-relevant tools immediately and reconcile on DOM changes
        self.syncPageTools();
        self.startLifecycleObserver();

        // Expose global API with consent gate
        window.AEMWebMCP = {
            version: self.version,
            consented: !!window.AEM_WEBMCP_CONSENT,

            _checkConsent: function () {
                if (!self.enabled) return false;
                if (this.consented || self.canExposeAPI() || window.WEBMCP_CONSENT === true || window.AEM_WEBMCP_CONSENT === true) {
                    this.consented = true;
                    self.consentGiven = true;
                    return true;
                }
                this._showConsentUI();
                return false;
            },

            _showConsentUI: function () {
                if (document.getElementById('webmcp-consent-wrapper')) return;

                var host = document.createElement('div');
                host.id = 'webmcp-consent-wrapper';
                document.body.appendChild(host);

                var shadow = host.attachShadow({ mode: 'open' });

                var style = document.createElement('style');
                style.textContent = '\
                    :host { font-family: system-ui, -apple-system, sans-serif; }\
                    #bar {\
                        position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%) translateY(150%);\
                        width: 90%; max-width: 600px; background: rgba(255, 255, 255, 0.8);\
                        backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.3);\
                        border-radius: 16px; padding: 16px 24px; box-shadow: 0 10px 40px rgba(0,0,0,0.1);\
                        display: flex; align-items: center; justify-content: space-between; transition: transform 0.5s ease;\
                    }\
                    #bar.visible { transform: translateX(-50%) translateY(0); }\
                    .message { font-size: 14px; color: #1f2937; }\
                    .actions { display: flex; gap: 12px; }\
                    button { padding: 8px 16px; border-radius: 8px; border: none; font-size: 13px; font-weight: 600; cursor: pointer; }\
                    .btn-allow { background: #6366f1; color: white; }\
                    .btn-deny { background: transparent; color: #6b7280; }\
                ';

                var bar = document.createElement('div');
                bar.id = 'bar';
                bar.innerHTML = '\
                    <div class="message"><b>AI Assistant</b> wants to help you with this page.</div>\
                    <div class="actions">\
                        <button class="btn-deny">Not now</button>\
                        <button class="btn-allow">Allow Access</button>\
                    </div>\
                ';

                shadow.appendChild(style);
                shadow.appendChild(bar);

                setTimeout(function () { bar.classList.add('visible'); }, 100);

                bar.querySelector('.btn-allow').onclick = function () {
                    window.AEMWebMCP.consented = true;
                    self.consentGiven = true;
                    bar.classList.remove('visible');
                    setTimeout(function () { host.remove(); }, 500);
                };

                bar.querySelector('.btn-deny').onclick = function () {
                    bar.classList.remove('visible');
                    setTimeout(function () { host.remove(); }, 500);
                };
            },

            // Wrap all actions with consent check
            getPageInfo: function () { return window.AEMWebMCP._checkConsent() ? self.getPageInfo() : { error: 'Consent required' }; },
            getPageScreenshot: function () { return window.AEMWebMCP._checkConsent() ? self.getPageScreenshot() : Promise.resolve({ error: 'Consent required' }); }
        };

        // Wrap remaining actions with shared schema validation and positional/object compatibility
        function wrapAction(id) {
            var action = actions[id];
            if (!action) return null;
            var schema = action.inputSchema || self.toInputSchema(action.parameters);
            if (action.strictSchema && schema && typeof schema.additionalProperties === 'undefined') {
                schema.additionalProperties = false;
            }
            return function () {
                if (!window.AEMWebMCP._checkConsent()) {
                    return { success: false, error: 'User consent required' };
                }
                var input = arguments[0];
                if (!input || typeof input !== 'object' || Array.isArray(input)) {
                    input = {};
                    var args = arguments;
                    Object.keys(action.parameters || {}).forEach(function (key, index) {
                        if (args[index] !== undefined) input[key] = args[index];
                    });
                }
                var validation = self.validateInput(input, schema);
                if (!validation.valid) {
                    return { success: false, error: validation.error, validationErrors: validation.errors };
                }
                return action.execute(input);
            };
        }

        ['getComponents', 'findComponent', 'findComponentsByCategory', 'interactComponent', 'fillForm', 'submitForm', 'getFormFields', 'navigate', 'clickElement', 'search', 'getSearchResults', 'addToCart', 'updateCartQuantity', 'expandAccordion', 'collapseAccordion', 'selectTab', 'carouselNext', 'carouselPrev', 'goToSlide', 'getElementInfo', 'waitForElement', 'getAccessibilityTree', 'speakText'].forEach(function (id) {
            var wrapped = wrapAction(id);
            if (wrapped) window.AEMWebMCP[id] = wrapped;
        });

        window.AEMWebMCP.interact = window.AEMWebMCP.interactComponent;
    };

    // ==================== DEBUG PANEL ====================

    A.createDebugPanel = function () {
        if (document.getElementById('webmcp-debug-panel')) return;

        var panel = document.createElement('div');
        panel.id = 'webmcp-debug-panel';
        panel.innerHTML = '\
            <style>\
                #webmcp-debug-panel {\
                    position: fixed; bottom: 10px; right: 10px; width: 350px; max-height: 400px;\
                    background: #1a1a2e; color: #eee; font-family: monospace; font-size: 12px;\
                    padding: 15px; border-radius: 8px; z-index: 999999; box-shadow: 0 4px 20px rgba(0,0,0,0.5);\
                    overflow: auto;\
                }\
                #webmcp-debug-panel h3 { margin: 0 0 10px 0; color: #00d9ff; font-size: 14px; border-bottom: 1px solid #333; padding-bottom: 8px; }\
                #webmcp-debug-panel .webmcp-stat { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid #333; }\
                #webmcp-debug-panel .webmcp-stat-label { color: #888; }\
                #webmcp-debug-panel .webmcp-stat-value { color: #00ff88; }\
                #webmcp-debug-panel .webmcp-components { margin-top: 10px; max-height: 250px; overflow: auto; }\
                #webmcp-debug-panel .webmcp-comp-item { padding: 4px 8px; margin: 2px 0; background: #16213e; border-radius: 4px; font-size: 11px; }\
                #webmcp-debug-panel .webmcp-comp-category { color: #ff6b6b; }\
                #webmcp-debug-panel .webmcp-comp-action { color: #4ecdc4; }\
                #webmcp-debug-panel .webmcp-comp-desc { color: #aaa; font-size: 10px; }\
                #webmcp-debug-panel .close-btn { position: absolute; top: 5px; right: 10px; cursor: pointer; color: #666; }\
            </style>\
            <span class="close-btn" onclick="this.parentElement.remove()">&#10005;</span>\
            <h3>&#129302; AEM WebMCP Debug</h3>\
            <div class="webmcp-stats"></div>\
            <div class="webmcp-components"></div>\
        ';
        document.body.appendChild(panel);

        var components = A.getAllComponents();
        var categories = {};
        components.forEach(function (c) { categories[c.category] = (categories[c.category] || 0) + 1; });

        var stats = panel.querySelector('.webmcp-stats');
        function appendStat(labelText, valueText) {
            var row = document.createElement('div');
            row.className = 'webmcp-stat';
            var labelEl = document.createElement('span');
            labelEl.className = 'webmcp-stat-label';
            labelEl.textContent = labelText;
            var valueEl = document.createElement('span');
            valueEl.className = 'webmcp-stat-value';
            valueEl.textContent = String(valueText);
            row.append(labelEl, valueEl);
            stats.appendChild(row);
        }
        appendStat('Total Components', components.length);
        appendStat('Categories', Object.keys(categories).length);
        Object.keys(categories).forEach(function (cat) {
            appendStat(cat, categories[cat]);
        });

        var compList = panel.querySelector('.webmcp-components');
        components.forEach(function (c) {
            var item = document.createElement('div');
            item.className = 'webmcp-comp-item';
            var catEl = document.createElement('span');
            catEl.className = 'webmcp-comp-category';
            catEl.textContent = '[' + (c.category || '') + ']';
            var actEl = document.createElement('span');
            actEl.className = 'webmcp-comp-action';
            actEl.textContent = c.action || '';
            var descEl = document.createElement('div');
            descEl.className = 'webmcp-comp-desc';
            descEl.textContent = c.description || '';
            item.append(catEl, document.createTextNode(' '), actEl, descEl);
            compList.appendChild(item);
        });
    };

    // ==================== INIT ====================

    A.init = function () {
        if (!A.enabled) {
            A.debug && console.log('[WebMCP] Disabled via WEBMCP_ENABLED flag');
            return;
        }

        A.debug && console.log('[WebMCP] Initializing AEM WebMCP Automator v' + A.version);

        A.enhanceAllComponents();
        A.exposeWebMCPAPI();

        if (A.debug || window.WEBMCP_SHOW_PANEL) {
            A.createDebugPanel();
        }

        document.addEventListener('foundation-contentloaded', function () {
            A.enhanceAllComponents();
            A.syncPageTools();
        });

        A.debug && console.log('[WebMCP] Ready - enhanced',
            document.querySelectorAll('[data-webmcp-action]').length, 'components');
    };

    // ==================== BOOT ====================

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { A.init(); });
    } else {
        A.init();
    }

    window.AEMWebMCPAutomator = A;

})(document, window);
