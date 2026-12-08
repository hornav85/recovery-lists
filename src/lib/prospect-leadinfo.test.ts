import assert from "node:assert/strict";
import { hasRealLeadInfo, isBlankLeadField } from "./prospect";

assert.equal(isBlankLeadField(""), true);
assert.equal(isBlankLeadField("—"), true);
assert.equal(isBlankLeadField("n/a"), true);
assert.equal(isBlankLeadField("Charles Romans"), false);

assert.equal(
  hasRealLeadInfo({
    name: "Charles Romans",
    phone: "+19549946292",
    address: "123 Main St",
  }),
  true,
);

assert.equal(
  hasRealLeadInfo({
    name: "",
    phone: "",
    address: "",
  }),
  false,
);

assert.equal(
  hasRealLeadInfo({
    name: "—",
    cell: "+19549946292",
    address: "123 Main",
  }),
  false,
);

assert.equal(
  hasRealLeadInfo({
    name: "Ada",
    cell: "+13055550101",
    address: "",
  }),
  false,
  "address required",
);

console.log("prospect leadinfo tests ok");
