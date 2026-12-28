import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import IntegrationForm from "./IntegrationForm";
import { INTEGRATIONS } from "./integrationMeta";
import type { SectionSchema } from "./types";

// Mirror of SECTIONS.pathao.fields in backend/src/settings/definitions.js.
// Hard-coded so the dashboard never imports backend code. Internal fields
// (accountHash) are not sent to the browser, so they are left out.
const BACKEND_PATHAO_FIELDS = [
  "enabled", "environment", "clientId", "clientSecret", "username", "password", "storeId",
  "webhookSecret", "webhookIntegrationSecret", "defaultWeightKg", "defaultItemType",
  "defaultDeliverySpeed", "goLiveReturnEvents", "goLiveTestPressed", "bulkMode",
];

const pathaoSchema: SectionSchema = {
  key: "pathao",
  path: "couriers/pathao",
  testable: false,
  fields: [
    { name: "enabled", type: "boolean", required: false, default: false },
    { name: "environment", type: "enum", required: true, default: "live", values: ["sandbox", "live"] },
    { name: "password", type: "secret", required: true },
  ],
};

describe("Pathao integration meta", () => {
  const fields = INTEGRATIONS.pathao.fields;

  it("has no baseUrl", () => {
    expect("baseUrl" in fields).toBe(false);
  });

  it("labels every field in the backend pathao schema", () => {
    for (const name of BACKEND_PATHAO_FIELDS) expect(fields[name]?.label, name).toBeTruthy();
    expect(Object.keys(fields).sort()).toEqual([...BACKEND_PATHAO_FIELDS].sort());
  });

  it("renders the environment as a Live/Sandbox select and the password as a secret input", () => {
    render(
      <IntegrationForm
        schema={pathaoSchema}
        values={{ enabled: false, environment: "live", password: { isSet: false } }}
        canEdit
        onSave={vi.fn()}
        onTest={vi.fn()}
      />,
    );
    const select = screen.getByLabelText(/environment/i) as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Sandbox", "Live"]);
    expect(screen.getByLabelText(/^password/i)).toHaveProperty("type", "password");
    expect(screen.getByText("Use Sandbox to try without real parcels.")).toBeTruthy();
  });
});
