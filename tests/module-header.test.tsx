import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ModuleHeader } from "@/components/module-header";
import { TabBar } from "@/components/ui";

/**
 * The module header and the tab bar under it, drawn `compact` for Change
 * Orders (2026-12-01): the blurb on the title's row as one line, cut with an
 * ellipsis and whole on hover, and the tabs closer under the hairline.
 *
 * Compact is opt-in and adds classes only, so the first block pins every
 * other module's header to the markup main rendered before it existed -
 * rendered from origin/main at 7899cfe with these exact props.
 */

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

const TABS = [
  { href: "/x", label: "One", active: true },
  { href: "/x/two", label: "Two (3)", active: false },
];

describe("every header drawn without compact renders exactly as before", () => {
  // origin/main at 7899cfe, before `compact` existed.
  const BASE_WITH_BLURB_AND_TABS = "<header class=\"shrink-0\" style=\"--module-accent:var(--phb-cyan);--module-accent-ink:var(--phb-cyan-ink)\"><div class=\"flex items-center gap-2.5\"><span class=\"diamond diamond--filled\" style=\"color:var(--module-accent)\" aria-hidden=\"true\"></span><h1 class=\"font-display text-[1.0625rem] font-semibold uppercase tracking-[0.06em]\">Building Automation</h1></div><div class=\"mt-2 h-px w-full\" style=\"background:var(--module-accent)\" aria-hidden=\"true\"></div><p class=\"mt-3 max-w-3xl text-sm text-[var(--muted)]\">What this screen is for, in one line.</p><nav aria-label=\"Sections\" class=\"mt-3 flex items-center justify-between\"><ul class=\"-mb-px flex gap-1 border-b border-[var(--border)]\"><li><a aria-current=\"page\" class=\"inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[0.8125rem] transition-colors font-medium text-[var(--foreground)]\" style=\"border-color:var(--module-accent)\" href=\"/x\">One</a></li><li><a class=\"inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[0.8125rem] transition-colors border-transparent text-[var(--muted)] hover:text-[var(--foreground)]\" href=\"/x/two\">Two (3)</a></li></ul></nav></header>";
  const BASE_BARE = "<header class=\"shrink-0\" style=\"--module-accent:var(--phb-red);--module-accent-ink:var(--phb-red-ink)\"><div class=\"flex items-center gap-2.5\"><span class=\"diamond diamond--filled\" style=\"color:var(--module-accent)\" aria-hidden=\"true\"></span><h1 class=\"font-display text-[1.0625rem] font-semibold uppercase tracking-[0.06em]\">Change Orders</h1></div><div class=\"mt-2 h-px w-full\" style=\"background:var(--module-accent)\" aria-hidden=\"true\"></div></header>";
  const BASE_ACCENT = "<header class=\"shrink-0\" style=\"--module-accent:var(--phb-purple);--module-accent-ink:var(--phb-purple)\"><div class=\"flex items-center gap-2.5\"><span class=\"diamond diamond--filled\" style=\"color:var(--module-accent)\" aria-hidden=\"true\"></span><h1 class=\"font-display text-[1.0625rem] font-semibold uppercase tracking-[0.06em]\">Admin</h1></div><div class=\"mt-2 h-px w-full\" style=\"background:var(--module-accent)\" aria-hidden=\"true\"></div></header>";
  const BASE_TAB_BAR = "<nav aria-label=\"Sections\" class=\"mt-3 flex items-center justify-between\"><ul class=\"-mb-px flex gap-1 border-b border-[var(--border)]\"><li><a aria-current=\"page\" class=\"inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[0.8125rem] transition-colors font-medium text-[var(--foreground)]\" style=\"border-color:var(--module-accent)\" href=\"/x\">One</a></li><li><a class=\"inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[0.8125rem] transition-colors border-transparent text-[var(--muted)] hover:text-[var(--foreground)]\" href=\"/x/two\">Two (3)</a></li></ul><div class=\"flex items-center gap-2\"><span>act</span></div></nav>";

  it("a header with a blurb and a tab bar (Building Automation's shape)", () => {
    expect(
      html(
        <ModuleHeader moduleKey="bas" title="Building Automation" blurb="What this screen is for, in one line.">
          <TabBar label="Sections" tabs={TABS} />
        </ModuleHeader>,
      ),
    ).toBe(BASE_WITH_BLURB_AND_TABS);
  });

  it("a header with neither (a module placeholder's shape)", () => {
    expect(html(<ModuleHeader moduleKey="change-orders" title="Change Orders" />)).toBe(BASE_BARE);
  });

  it("a header with its own accent and an empty blurb (Admin's shape)", () => {
    expect(html(<ModuleHeader moduleKey="admin" title="Admin" blurb="" accent="var(--phb-purple)" />)).toBe(BASE_ACCENT);
  });

  it("a tab bar with actions", () => {
    expect(html(<TabBar label="Sections" tabs={TABS} actions={<span>act</span>} />)).toBe(BASE_TAB_BAR);
  });
});

describe("compact", () => {
  const BLURB = 'Emails the automation left for a person. Replies are "real" email.';
  const markup = html(
    <ModuleHeader moduleKey="change-orders" title="Change Orders" blurb={BLURB} compact>
      <TabBar compact label="Sections" tabs={TABS} />
    </ModuleHeader>,
  );

  it("puts the blurb on the title's row, one truncated line, the whole sentence in its title", () => {
    // The row: diamond, title, blurb - and the row closes after the blurb.
    expect(markup).toMatch(
      /<div class="flex min-w-0 items-center gap-2\.5"><span class="diamond[^"]*"[^>]*><\/span><h1 class="shrink-0 [^"]*">Change Orders<\/h1><p data-testid="module-blurb" class="[^"]*\btruncate\b[^"]*" title="Emails the automation left for a person\. Replies are &quot;real&quot; email\.">Emails the automation left for a person\. Replies are &quot;real&quot; email\.<\/p><\/div>/,
    );
    // And nowhere else: no second paragraph under the hairline.
    expect(markup.match(/Emails the automation/g)).toHaveLength(2); // text + title
    expect(markup).not.toContain("max-w-3xl");
  });

  it("keeps the title whole and lets the blurb give way", () => {
    expect(markup).toMatch(/<h1 class="shrink-0 /);
    expect(markup).toMatch(/data-testid="module-blurb" class="[^"]*\bmin-w-0\b/);
  });

  it("draws the hairline and the tabs closer: 6 px and 4 px rather than 8 and 12", () => {
    expect(markup).toContain('<div class="mt-1.5 h-px w-full"');
    expect(markup).toContain('<nav aria-label="Sections" class="mt-1 flex items-center justify-between">');
  });

  it("renders no blurb paragraph and no empty title for an absent or empty blurb", () => {
    for (const blurb of [undefined, ""]) {
      const bare = html(<ModuleHeader moduleKey="change-orders" title="Change Orders" blurb={blurb} compact />);
      expect(bare).not.toContain("module-blurb");
      expect(bare).not.toContain("<p");
      expect(bare).not.toContain("title=");
    }
  });

  it("changes nothing on a tab bar but the space above it", () => {
    const compactBar = html(<TabBar compact label="Sections" tabs={TABS} actions={<span>act</span>} />);
    expect(compactBar.replace('class="mt-1 flex', 'class="mt-3 flex')).toBe(
      html(<TabBar label="Sections" tabs={TABS} actions={<span>act</span>} />),
    );
  });
});
