import { scimJson, SCHEMA_USER, SCHEMA_GROUP, SCHEMA_ENTERPRISE, SCHEMA_LIST } from "@/lib/scim";

export const GET = async () =>
  scimJson({
    schemas: [SCHEMA_LIST], totalResults: 2, startIndex: 1, itemsPerPage: 2,
    Resources: [
      { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "User", name: "User", endpoint: "/Users", schema: SCHEMA_USER, schemaExtensions: [{ schema: SCHEMA_ENTERPRISE, required: false }] },
      { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "Group", name: "Group", endpoint: "/Groups", schema: SCHEMA_GROUP },
    ],
  });
