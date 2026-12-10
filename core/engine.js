(() => {
  "use strict";
  // Validate grammar first; lexical replacement preserves number types, duplicate keys,
  // key spelling and array/object structure, even for large integers.
  function sanitizeJSON(source) {
    const input = source.replace(/^\uFEFF/, "");
    const parsed = JSON.parse(input);
    void parsed;
    const tokens = /"(?:[^"\\]|\\[\s\S])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g;
    let count = 0;
    const colon = /\s*:/y;
    const output = input.replace(tokens, (token, offset) => {
      colon.lastIndex = offset + token.length;
      if (token[0] === '"' && colon.test(input)) return token;
      const type = token[0] === '"' ? "string" : token === "null" ? "null" :
        token === "true" || token === "false" ? "boolean" :
        /[.eE]/.test(token) ? "float" : "int";
      count++;
      return JSON.stringify(type);
    });
    JSON.parse(output);
    return {output, count};
  }
  if (typeof module !== "undefined" && module.exports) module.exports = {sanitizeJSON};
  else Object.defineProperty(globalThis, "__SANITIZE_GATEWAY_ENGINE__", {value:sanitizeJSON, configurable:true});
})();
