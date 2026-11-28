import { scimJson, SCHEMA_USER, SCHEMA_GROUP, SCHEMA_LIST } from "@/lib/scim";

const attr = (name: string, type = "string", extra: Record<string, unknown> = {}) => ({ name, type, multiValued: false, required: false, mutability: "readWrite", returned: "default", ...extra });

export const GET = async () =>
  scimJson({
    schemas: [SCHEMA_LIST], totalResults: 2, startIndex: 1, itemsPerPage: 2,
    Resources: [
      { id: SCHEMA_USER, name: "User", attributes: [attr("userName", "string", { required: true, uniqueness: "server" }), attr("displayName"), attr("title"), attr("active", "boolean"), attr("name", "complex"), attr("emails", "complex", { multiValued: true }), attr("externalId")] },
      { id: SCHEMA_GROUP, name: "Group", attributes: [attr("displayName", "string", { required: true }), attr("members", "complex", { multiValued: true }), attr("externalId")] },
    ],
  });
