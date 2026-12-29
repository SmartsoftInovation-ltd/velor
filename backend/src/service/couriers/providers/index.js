// Provider registry. Built-ins load lazily so requiring this file stays cheap and
// free of provider dependencies.
const { CourierProvider } = require("./CourierProvider");
const { customError } = require("../../../lib/CustomError");

const registered = new Map();

// name -> () => provider instance.
const BUILT_IN = {
  steadfast: () => require("./steadfast/steadfastProvider").steadfastProvider,
  pathao: () => require("./pathao/pathaoProvider").pathaoProvider,
};

const key = (name) => String(name || "").trim().toLowerCase();

function registerProvider(provider) {
  if (!(provider instanceof CourierProvider)) {
    throw new Error("Courier provider must extend CourierProvider");
  }
  const name = key(provider.name);
  if (!name) throw new Error("Courier provider must have a non-empty name");
  if (registered.has(name) || Object.prototype.hasOwnProperty.call(BUILT_IN, name)) {
    throw new Error(`Courier provider already registered: ${name}`);
  }
  registered.set(name, provider);
}

function getProvider(name) {
  const k = key(name);
  if (registered.has(k)) return registered.get(k);
  if (Object.prototype.hasOwnProperty.call(BUILT_IN, k)) {
    const provider = BUILT_IN[k]();
    registered.set(k, provider);
    return provider;
  }
  throw new customError(`Unknown courier provider: ${name}`, 422, "COURIER_UNKNOWN_PROVIDER");
}

function hasProvider(name) {
  const k = key(name);
  return registered.has(k) || Object.prototype.hasOwnProperty.call(BUILT_IN, k);
}

function listProviders() {
  return [...new Set([...registered.keys(), ...Object.keys(BUILT_IN)])].sort();
}

module.exports = { registerProvider, getProvider, hasProvider, listProviders };
