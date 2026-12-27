import { describe, expect, it, vi } from "vitest";
import { ConsoleDraftStore } from "./instance-workspace-model";
describe("Authenticated console draft cache", () => {
	it("isolates exact instance keys and clears only the submitted draft", () => {
		const cache = new ConsoleDraftStore();
		cache.write("smp", "synthetic draft");
		cache.write("towny", "another draft");
		expect(cache.read("smp")).toBe("synthetic draft");
		expect(cache.read("towny")).toBe("another draft");
		cache.write("smp", "");
		expect(cache.read("smp")).toBe("");
		expect(cache.read("towny")).toBe("another draft");
	});
	it("does not hydrate another workspace or leave drafts after clear", () => {
		const original = new ConsoleDraftStore();
		original.write("smp", "fixture");
		expect(new ConsoleDraftStore().read("smp")).toBe("");
		original.clear();
		expect(original.read("smp")).toBe("");
	});
	it("rejects malformed identities and bounds text", () => {
		const cache = new ConsoleDraftStore();
		cache.write("../towny", "bad");
		cache.write("SMP", "bad");
		cache.write("smp", "x".repeat(200));
		expect(cache.read("../towny")).toBe("");
		expect(cache.read("SMP")).toBe("");
		expect(cache.read("smp")).toBe("x".repeat(160));
	});
	it("notifies on changed drafts only while subscribed and bounds retained ids", () => {
		const cache = new ConsoleDraftStore(),
			listener = vi.fn(),
			stop = cache.subscribe(listener);
		cache.write("first", "test");
		cache.write("first", "test");
		expect(listener).toHaveBeenCalledTimes(1);
		stop();
		for (let i = 0; i < 128; i++) cache.write("fixture-" + i, "draft");
		expect(cache.read("first")).toBe("");
		expect(cache.read("fixture-127")).toBe("draft");
		expect(listener).toHaveBeenCalledTimes(1);
	});
});
