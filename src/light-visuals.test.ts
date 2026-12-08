import { assert, test } from "orca/testing";
import { curve, incident, readControls } from "./light-visuals";
import type { Relation } from "./protocol";

test("connections default on, saved off survives, either endpoint highlights only incident links", () => {
  assert.equal(readControls(null).showConnections, true);
  assert.equal(readControls({ showConnections: false }).showConnections, false);
  assert.equal(readControls({ showConnections: true }).showConnections, true);
  const links: Relation[] = [{ from: "bot", to: "worker", kind: "parent", label: "parent" }, { from: "other", to: "sibling", kind: "owner", label: "owner" }];
  assert.deepEqual(incident(links, "bot"), [links[0]]);
  assert.deepEqual(incident(links, "worker"), [links[0]]);
  assert.deepEqual(incident(links, "sibling"), [links[1]]);
  assert.deepEqual(incident(links, null), []);
  assert.equal(curve({ x: 10, y: 20 }, { x: 80, y: 100 }), "M 10 20 C 10 60 80 60 80 100");
});
