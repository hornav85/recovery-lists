import assert from "node:assert/strict";
import { scrubParsedRows } from "./manual-lists";
import {
  scrubPhoneKey,
  scrubReasonForPhone,
  shouldHideOnAdditionalList,
  type ScrubSets,
} from "./scrub";

function sets(partial: Partial<ScrubSets>): ScrubSets {
  return {
    dnc: partial.dnc ?? new Set(),
    activeRecovery: partial.activeRecovery ?? new Set(),
    otherAdditional: partial.otherAdditional ?? new Set(),
    additionalOwner: partial.additionalOwner ?? new Map(),
  };
}

assert.equal(scrubPhoneKey("+17865467949"), "7865467949");
assert.equal(scrubPhoneKey("(786) 546-7949"), "7865467949");
assert.equal(scrubPhoneKey("0000000000"), null);
assert.equal(scrubPhoneKey("123"), null);

const base = sets({
  dnc: new Set(["1111111111"]),
  activeRecovery: new Set(["2222222222"]),
  otherAdditional: new Set(["3333333333"]),
  additionalOwner: new Map([
    ["3333333333", 1],
    ["4444444444", 5],
  ]),
});

assert.equal(scrubReasonForPhone("1111111111", base), "dnc");
assert.equal(scrubReasonForPhone("2222222222", base), "on_recovery");
assert.equal(scrubReasonForPhone("3333333333", base), "on_other_additional");
assert.equal(scrubReasonForPhone("9999999999", base), null);

assert.equal(shouldHideOnAdditionalList("1111111111", 9, base), true);
assert.equal(shouldHideOnAdditionalList("2222222222", 9, base), true);
// Older additional list owns 333… → hide on newer list 9
assert.equal(shouldHideOnAdditionalList("3333333333", 9, base), true);
// This list id 5 owns 444… in the map as owner — wait, owner is 5, listId 5 is not < 5
assert.equal(shouldHideOnAdditionalList("4444444444", 5, base), false);
assert.equal(shouldHideOnAdditionalList("4444444444", 6, base), true);
assert.equal(shouldHideOnAdditionalList("9999999999", 9, base), false);

const rows = [
  {
    name: "A",
    phone: "+11111111111",
    phoneKey: "1111111111",
    fields: {},
  },
  {
    name: "B",
    phone: "+12222222222",
    phoneKey: "2222222222",
    fields: {},
  },
  {
    name: "C",
    phone: "+13333333333",
    phoneKey: "3333333333",
    fields: {},
  },
  {
    name: "D",
    phone: "+19999999999",
    phoneKey: "9999999999",
    fields: {},
  },
];
const { kept, report } = scrubParsedRows(rows, base);
assert.equal(kept.length, 1);
assert.equal(kept[0].name, "D");
assert.equal(report.removedDnc, 1);
assert.equal(report.removedOnRecovery, 1);
assert.equal(report.removedOnOtherAdditional, 1);

console.log("scrub tests ok");
