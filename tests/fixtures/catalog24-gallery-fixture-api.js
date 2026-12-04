// Browser-only test double bundled in place of the frontend sites-api-client and
// sonner modules by tests/catalog24-gallery-browser.test.ts. Template discovery
// methods issue real HTTP GETs, built exactly like the production client, to a
// server backed by the production TemplateCatalogService. Other workspace calls
// go to a local fixture endpoint. Nothing here can reach AI, billing or storage.
const json = async response => {
  if (!response.ok) throw new Error(`Fixture request failed (${response.status})`);
  return response.json();
};
const rpc = (method, args, signal) => fetch("/__fixture", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, args }), signal,
}).then(json);

class FixtureSitesApiClient {
  siteTemplates(categoryOrQuery, signal) {
    const values = typeof categoryOrQuery === "string" ? { category: categoryOrQuery } : categoryOrQuery ?? {};
    const parameters = new URLSearchParams();
    for (const key of ["category", "subcategory", "search", "page", "limit"])
      if (values[key] !== undefined && values[key] !== "") parameters.set(key, String(values[key]));
    for (const tag of values.tags ?? []) parameters.append("tags", tag);
    const query = parameters.toString();
    return fetch(`/api/site-templates${query ? `?${query}` : ""}`, { signal }).then(json);
  }
  siteTemplate(templateKey, signal) {
    return fetch(`/api/site-templates/${encodeURIComponent(templateKey)}`, { signal }).then(json);
  }
  async siteTemplateCategories(signal) {
    return (await fetch("/api/site-categories", { signal }).then(json)).data;
  }
}

export class PlaygroundApiClient extends FixtureSitesApiClient {
  constructor() {
    super();
    return new Proxy(this, {
      get(target, property) {
        if (property in target || typeof property !== "string") return target[property];
        return (...args) => rpc(property, args.filter(value => !(value instanceof AbortSignal)).map(value => (value instanceof File ? value.name : value)));
      },
    });
  }
}
export { PlaygroundApiClient as SitesApiClient };
export class SitesApiError extends Error {}
export const isVercelInstallUrl = () => false;
export const formatProviderName = value => value.charAt(0).toUpperCase() + value.slice(1);
export const toast = { success: () => undefined, error: () => undefined, info: () => undefined, message: () => undefined };
export const Toaster = () => null;
