import type { PipelineStage } from "mongoose";
import type { ActiveTemplateQuery } from "../repositories.js";

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Resolve the same latest active version as instantiation BEFORE searching or
 * paginating. Subcategory facets describe the category/tag/search result set
 * before the subcategory filter, so a selected subcategory never hides its siblings.
 */
export function templateCatalogPipeline(query: ActiveTemplateQuery): PipelineStage[] {
  const filter: Record<string, unknown> = {};
  if (query.categoryId) filter.categoryId = query.categoryId;
  if (query.tags.length) filter.tags = { $all: [...query.tags] };
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter.$or = ["name", "description", "templateKey", "tags", "subcategory.key", "subcategory.name"]
      .map(field => ({ [field]: pattern }));
  }
  const selected = query.subcategory ? { "subcategory.key": query.subcategory } : {};
  return [
    { $match: { status: "active" } },
    { $sort: { templateKey: 1, version: -1, _id: 1 } },
    { $group: { _id: "$templateKey", template: { $first: "$$ROOT" } } },
    { $replaceRoot: { newRoot: "$template" } },
    { $match: filter },
    { $addFields: { catalogDisplayOrder: { $ifNull: ["$displayOrder", 1_000_001] } } },
    { $sort: { catalogDisplayOrder: 1, templateKey: 1, _id: 1 } },
    { $facet: {
      items: [{ $match: selected }, { $skip: (query.page - 1) * query.limit }, { $limit: query.limit }, { $unset: "catalogDisplayOrder" }],
      totals: [{ $match: selected }, { $count: "total" }],
      subcategories: [
        { $match: { "subcategory.key": { $type: "string" } } },
        { $group: { _id: "$subcategory.key", name: { $first: "$subcategory.name" }, count: { $sum: 1 }, order: { $min: "$catalogDisplayOrder" } } },
        { $sort: { order: 1, _id: 1 } },
      ],
    } },
  ];
}
