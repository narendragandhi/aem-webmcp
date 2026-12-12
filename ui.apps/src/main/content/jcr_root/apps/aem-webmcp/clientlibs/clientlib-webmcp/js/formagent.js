/**
 * AEM WebMCP Form Agent
 * Bridges Web AI dialogue with WebMCP Form Tools
 */
(function (document, window) {
    'use strict';

    function throwIfAborted(signal) {
        if (signal && signal.aborted) {
            throw signal.reason || new DOMException('Operation canceled', 'AbortError');
        }
    }

    const FormAgent = {
        activeForm: null,
        requiredFields: [],
        collectedData: {},

        allFields: [],

        /**
         * 1. Discovery: Find the first or best form on the page
         */
        async discoverForm(options = {}) {
            throwIfAborted(options && options.signal);
            if (!window.AEMWebMCP) return null;
            
            try {
                const components = await window.AEMWebMCP.getComponents();
                throwIfAborted(options && options.signal);
                if (!Array.isArray(components)) return null;
                
                let formComp = components.find(c => c.selector && c.selector.includes('#contact-form'));
                
                if (!formComp) {
                    formComp = components.find(c => c.action === 'form');
                }
                
                if (formComp) {
                    this.activeForm = formComp;
                    console.log('[FormAgent] Discovered form:', this.activeForm.selector);
                    return this.activeForm;
                }
            } catch (e) {
                if (e && e.name === 'AbortError') throw e;
                console.warn('[FormAgent] discoverForm failed:', e.message);
            }
            return null;
        },

        /**
         * 2. Analysis: Get the fields and build the "interview" plan
         */
        async analyzeFields(options = {}) {
            throwIfAborted(options && options.signal);
            if (!this.activeForm) return [];
            
            try {
                const result = await window.AEMWebMCP.getFormFields({ selector: this.activeForm.selector });
                throwIfAborted(options && options.signal);
                if (result && result.success && Array.isArray(result.fields)) {
                    this.allFields = result.fields;
                    this.requiredFields = result.fields.filter(f => f.required);
                    console.log('[FormAgent] Discovered fields:', this.allFields.length);
                    return this.allFields;
                }
            } catch (e) {
                if (e && e.name === 'AbortError') throw e;
                console.warn('[FormAgent] analyzeFields failed:', e.message);
            }
            return [];
        },

        /**
         * 3. Dialogue: Map user natural language to form fields
         */
        async processInput(text, options = {}) {
            const signal = options && options.signal;
            throwIfAborted(signal);
            console.log('[FormAgent] Processing input:', text);
            if (window.AEMLLMAgent && window.AEMLLMAgent.session) {
                try {
                    const schema = {
                        type: 'object',
                        properties: this.allFields.reduce((acc, f) => {
                            acc[f.name] = { type: 'string', description: `The value for field ${f.label || f.name}` };
                            return acc;
                        }, {})
                    };

                    const intent = await window.AEMLLMAgent.parseIntent(text, schema, { signal });
                    throwIfAborted(signal);
                    if (intent) {
                        console.log('[FormAgent] LLM Intent parsed:', intent);
                        for (const [name, value] of Object.entries(intent)) {
                            throwIfAborted(signal);
                            if (value && value !== 'unknown') {
                                await this.fillField(name, value, { signal });
                                // Design: Small staggered delay between fields
                                await new Promise((resolve, reject) => {
                                    if (signal && signal.aborted) {
                                        reject(signal.reason || new DOMException('Operation canceled', 'AbortError'));
                                        return;
                                    }
                                    let timer;
                                    const onAbort = () => {
                                        clearTimeout(timer);
                                        reject(signal.reason || new DOMException('Operation canceled', 'AbortError'));
                                    };
                                    if (signal) signal.addEventListener('abort', onAbort, { once: true });
                                    timer = setTimeout(() => {
                                        if (signal) signal.removeEventListener('abort', onAbort);
                                        resolve();
                                    }, 200);
                                });
                            }
                        }
                        return;
                    }
                } catch (e) {
                    if (e && e.name === 'AbortError') throw e;
                    console.warn('[FormAgent] LLM processing failed, using fallback', e);
                }
            }

            console.log('[FormAgent] Using pattern-matching fallback for input');
            await this.fallbackProcessInput(text, { signal });
        },

        async fallbackProcessInput(text, options = {}) {
            const signal = options && options.signal;
            throwIfAborted(signal);
            // Original pattern matcher logic...
            const patterns = {
                email: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
                phone: /\d{3}-\d{3}-\d{4}/,
                zip: /\d{5}/
            };

            for (const field of this.allFields) {
                throwIfAborted(signal);
                if (patterns[field.name] && text.match(patterns[field.name])) {
                    const val = text.match(patterns[field.name])[0];
                    await this.fillField(field.name, val, { signal });
                } else if (text.toLowerCase().includes(field.name.toLowerCase())) {
                    const parts = text.split(/is|is:|:|was/i);
                    if (parts.length > 1) {
                        await this.fillField(field.name, parts[1].trim(), { signal });
                    }
                }
            }
        },

        /**
         * 4. Action: Fill the actual DOM via WebMCP
         */
        async fillField(name, value, options = {}) {
            throwIfAborted(options && options.signal);
            console.log(`[FormAgent] Attempting to fill field: "${name}" with value: "${value}"`);
            
            // Debug: Log all inputs in the form
            const formEl = document.querySelector(this.activeForm.selector);
            if (formEl) {
                const inputs = Array.from(formEl.querySelectorAll('input, textarea, select'));
                console.log(`[FormAgent] Form has ${inputs.length} inputs:`, inputs.map(i => i.name).join(', '));
            }

            // Try specific selector first
            let selector = `${this.activeForm.selector} [name="${name}"]`;
            
            // Fallback: search globally if the form selector is just a class or might be unstable
            if (!document.querySelector(selector)) {
                console.log(`[FormAgent] Selector "${selector}" not found, trying global name search`);
                selector = `input[name="${name}"], textarea[name="${name}"], select[name="${name}"]`;
            }

            const target = document.querySelector(selector);
            if (target) {
                console.log(`[FormAgent] Found target element for "${name}", calling AEMWebMCP.fillForm`);
                const result = await window.AEMWebMCP.fillForm({
                    selector: selector,
                    value: value
                }, options);
                throwIfAborted(options && options.signal);
                console.log(`[FormAgent] AEMWebMCP.fillForm result for "${name}":`, JSON.stringify(result));
            } else {
                console.error(`[FormAgent] Could not find any element for name="${name}" with selector "${selector}"`);
            }
            
            this.collectedData[name] = value;
            this.checkProgress();
        },

        checkProgress() {
            const remaining = this.requiredFields.filter(f => !this.collectedData[f.name]);
            if (remaining.length === 0) {
                console.log('[FormAgent] All fields collected. Ready to submit!');
                window.AEMWebMCP.speakText({ text: 'I\'ve filled out the form for you. Would you like me to submit it?' });
            } else {
                const next = remaining[0];
                window.AEMWebMCP.speakText({ text: `Got it. Now, what is your ${next.name}?` });
            }
        }
    };

    window.AEMFormAgent = FormAgent;

})(document, window);
