export function resolve(specifier, context, nextResolve) {
  // Resolve browser URLs while running the editor modules in Node.
  if (/^\/editor\/[\w-]+\.js$/.test(specifier))
    return { url: new URL('../../site' + specifier, import.meta.url).href, format: 'module', shortCircuit: true };
  return nextResolve(specifier, context);
}
