/**
 * Template Engine
 * 
 * Replaces {{variable}} placeholders in message templates.
 * Supports spaces and special characters in variable names (e.g. {{Contact Name}}, {{Contcat Name}}).
 * Supports fallback/default values: {{variable|default_value}}
 * Supports tolerant variable resolution (exact, trimmed, case-insensitive, normalized).
 */

/**
 * Look up a variable in the variables dictionary with tolerant matching:
 * 1. Exact match (e.g. variables["Contcat Name"])
 * 2. Trimmed match (e.g. variables["Contcat Name".trim()])
 * 3. Case-insensitive match (e.g. "contcat name" -> "Contcat Name")
 * 4. Space/underscore/hyphen normalized match (e.g. "contcat_name" -> "Contcat Name")
 *
 * @param {string} varName
 * @param {Object} variables
 * @returns {any}
 */
export function resolveVariable(varName, variables = {}) {
  if (!varName || !variables || typeof variables !== 'object') return undefined;

  const raw = String(varName);
  if (variables[raw] !== undefined && variables[raw] !== null) {
    return variables[raw];
  }

  const trimmed = raw.trim();
  if (variables[trimmed] !== undefined && variables[trimmed] !== null) {
    return variables[trimmed];
  }

  const lowerTrimmed = trimmed.toLowerCase();
  for (const [key, val] of Object.entries(variables)) {
    if (key.trim().toLowerCase() === lowerTrimmed && val !== undefined && val !== null) {
      return val;
    }
  }

  const normKey = lowerTrimmed.replace(/[\s_\-]+/g, '');
  for (const [key, val] of Object.entries(variables)) {
    const kNorm = key.trim().toLowerCase().replace(/[\s_\-]+/g, '');
    if (kNorm === normKey && val !== undefined && val !== null) {
      return val;
    }
  }

  return undefined;
}

/**
 * Render a template with variables
 * @param {string} template - Message template with {{variable}} placeholders
 * @param {Object} variables - Key-value map of variable values
 * @returns {string} Rendered message
 */
export function renderTemplate(template, variables = {}) {
  if (!template) return '';

  return String(template).replace(/\{\{\s*([^{}|]+?)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g, (match, varName, fallback) => {
    const value = resolveVariable(varName, variables);
    
    // Use the variable value if it exists and is not empty
    if (value !== undefined && value !== null && value !== '') {
      return String(value);
    }
    
    // Use fallback if provided
    if (fallback !== undefined) {
      return fallback;
    }

    // Return empty string if no value and no fallback
    return '';
  });
}

/**
 * Extract variable names from a template
 * @param {string} template - Message template
 * @returns {string[]} Array of variable names found
 */
export function extractVariables(template) {
  if (!template) return [];
  
  const regex = /\{\{\s*([^{}|]+?)\s*(?:\|[^}]*)?\}\}/g;
  const variables = new Set();
  let match;
  
  while ((match = regex.exec(template)) !== null) {
    const varName = match[1].trim();
    if (varName) {
      variables.add(varName);
    }
  }
  
  return [...variables];
}

/**
 * Validate that all required variables are present in the mapping
 * @param {string} template - Message template
 * @param {Object} fieldMapping - Field mapping from parser
 * @returns {Object} { valid, missingVariables, availableVariables, requiredVariables }
 */
export function validateTemplate(template, fieldMapping = {}) {
  const requiredVars = extractVariables(template);
  const availableVars = Object.keys(fieldMapping || {}).filter(k => k !== 'phone');
  
  const missingVars = requiredVars.filter(v => {
    return !availableVars.some(avail => {
      if (avail === v || avail.trim().toLowerCase() === v.trim().toLowerCase()) return true;
      const n1 = avail.trim().toLowerCase().replace(/[\s_\-]+/g, '');
      const n2 = v.trim().toLowerCase().replace(/[\s_\-]+/g, '');
      return n1 === n2;
    });
  });
  
  return {
    valid: missingVars.length === 0,
    missingVariables: missingVars,
    availableVariables: availableVars,
    requiredVariables: requiredVars
  };
}

/**
 * Preview a rendered template with sample data
 * @param {string} template - Message template
 * @param {Object} sampleData - Sample variable values
 * @returns {string} Rendered preview
 */
export function previewTemplate(template, sampleData = {}) {
  return renderTemplate(template, sampleData);
}
