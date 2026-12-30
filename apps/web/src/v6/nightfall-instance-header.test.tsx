import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("./NightfallShell",()=>({Panorama:({world}:{world:string})=><picture data-test-world={world}/>}));
import { InstanceWorkspaceHeader, primarySection } from "./InstanceWorkspaceHeader";

const section = (id:string,label=id) => ({id,label,href:"#server/test/"+id.toLowerCase()});
const tabs = [
	section("Overview"),section("Console"),section("Players"),section("Worlds"),section("Backups"),section("Events"),
	section("Settings"),section("Gamerules"),section("Mods","Plugins"),section("Files"),
];
const render=(current:string,ctxTabs=tabs) => renderToStaticMarkup(<InstanceWorkspaceHeader name="Test" icon={<span>Icon</span>} status={<span>Running</span>} subtitle="Paper" current={current} tabs={ctxTabs} panorama="towny"/>);
describe("Nightfall instance sections",()=>{
	it("groups all original deep links under stable contextual primary destinations",()=>{
		expect(primarySection("Events")).toBe("overview");
		expect(primarySection("Worlds")).toBe("files");
		expect(primarySection("Mods")).toBe("files");
		expect(primarySection("Gamerules")).toBe("settings");
		expect(primarySection("Backups")).toBe("backups");
	});
	it("renders decoration on Summary only, with no duplicate primary label",()=>{
		const html=render("Overview");
		expect(html).toContain('data-test-world="towny"');
		expect(html).toContain('>Summary</a>');
		expect(html).toContain('>Events</a>');
		expect(html.match(/>Summary<\/a>/g)).toHaveLength(1);
		for(const page of ["Console","Events","Files","Worlds","Players","Backups","Gamerules","Mods","Settings"])expect(render(page)).not.toContain("data-test-world");
	});
	it("keeps related paths without leaking unavailable administrative links",()=>{
		expect(render("Worlds")).toContain('href="#server/test/worlds" aria-current="page"');
		expect(render("Worlds")).toContain('href="#server/test/mods"');
		const preview=render("Worlds",tabs.filter(t=>!["Files","Settings","Gamerules","Mods"].includes(t.id)));
		expect(preview.match(/>Worlds<\/a>/g)).toHaveLength(1);
		expect(preview).not.toContain('href="#server/test/settings"');
	});
	it("retains pilot Summary and Console without fabricated controls",()=>{
		const html=render("console",[section("overview"),section("console","Console")]);
		expect(html).toContain('>Summary</a>');
		expect(html).toContain('>Console</a>');
		expect(html).not.toMatch(/>Files<\/a>|>Players<\/a>|>Settings<\/a>|>Backups<\/a>/);
	});
});
