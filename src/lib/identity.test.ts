import assert from "node:assert/strict";
import { groupByIdentity, phoneToken, type IdentityRow } from "./identity";

let nextId = 1;
function row(over: Partial<IdentityRow> & { name?: string }): IdentityRow {
  const id = nextId++;
  return {
    id,
    prospect_key: `row:${id}`,
    prospect_id: null,
    phone: null,
    address: null,
    appointment_date: null,
    date_col: null,
    sheet_row_index: id,
    ...over,
  };
}

assert.equal(phoneToken("+17865467949"), "phone:7865467949");
assert.equal(phoneToken("786-546-7949"), "phone:7865467949");
assert.equal(phoneToken("17865467949"), "phone:7865467949");
assert.equal(phoneToken("0000000000"), null);
assert.equal(phoneToken("5551234"), null);
assert.equal(phoneToken(null), null);

// Same phone, different Prospect IDs: one person, newest appointment on top.
{
  const older = row({ prospect_id: "P1", phone: "+17865467949", appointment_date: "11/27/2026" });
  const newer = row({ prospect_id: "P2", phone: "7865467949", appointment_date: "11/30/2026" });
  const groups = groupByIdentity([older, newer]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0][0].id, newer.id);
  assert.equal(groups[0][1].id, older.id);
}

// Prospect ID on one row, phone only on another: linked through the shared phone.
{
  const withId = row({ prospect_id: "P9", phone: "+19546674734", appointment_date: "12/7/2026" });
  const phoneOnly = row({ phone: "(954) 667-4734", appointment_date: "11/1/2026" });
  assert.equal(groupByIdentity([phoneOnly, withId]).length, 1);
}

// Transitive: A-B share ID, B-C share phone.
{
  const a = row({ prospect_id: "P5", appointment_date: "11/01/2026" });
  const b = row({ prospect_id: "P5", phone: "3055550101", appointment_date: "11/02/2026" });
  const c = row({ phone: "+13055550101", appointment_date: "11/03/2026" });
  const groups = groupByIdentity([a, b, c]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0][0].id, c.id);
}

// Rows with nothing to match on are never merged with each other.
{
  const a = row({ appointment_date: "11/13/2026" });
  const b = row({ appointment_date: "11/13/2026" });
  assert.equal(groupByIdentity([a, b]).length, 2);
}

// Placeholder phones do not merge strangers.
{
  const a = row({ phone: "0000000000" });
  const b = row({ phone: "0000000000" });
  assert.equal(groupByIdentity([a, b]).length, 2);
}

// Different people stay separate.
{
  const a = row({ prospect_id: "A", phone: "3055550101" });
  const b = row({ prospect_id: "B", phone: "3055550202" });
  assert.equal(groupByIdentity([a, b]).length, 2);
}

// Appointment date (AB) wins over DATE; ties fall back to the later sheet row.
{
  const oldAppt = row({ appointment_date: "11/01/2026", date_col: "12/20/2026", phone: "3055550303" });
  const newAppt = row({ appointment_date: "12/01/2026", date_col: "11/01/2026", phone: "3055550303" });
  assert.equal(groupByIdentity([oldAppt, newAppt])[0][0].id, newAppt.id);

  const t1 = row({ appointment_date: "12/01/2026", phone: "3055550404", sheet_row_index: 10 });
  const t2 = row({ appointment_date: "12/01/2026", phone: "3055550404", sheet_row_index: 20 });
  assert.equal(groupByIdentity([t1, t2])[0][0].id, t2.id);
}

console.log("identity tests passed");
