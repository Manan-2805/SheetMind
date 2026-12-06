# SheetMind Liquid Glass audit

This is the record of the original Liquid Glass rollout. The [testing guide](TESTING.md) lists the current app workflows and verification commands.

The inventory assigns a material disposition to all 116 authored TSX files (52 web and 64 desktop), their route and portal states, Electron's host shell, and local preview delivery. Paths in the web and desktop sections are relative to the respective frontend's `src/`. Entries marked source-only have a material disposition and still need a rendered check for the indicated state. Generated output, third-party internals, and direct API modules are outside the visual inventory.

## Materials and renderer

- **Refractive.** The landing navigation and desktop workspace rail sample the actual browser backdrop through SVG `feDisplacementMap`. The red and green channels encode a rounded rectangle’s inward normal within a 17 px bevel. A flat center is neutral. A resize observer rebuilds a capped displacement texture when the lens geometry changes. The browser composites the live backdrop with theme-aware tint and rim highlights. The HTML labels, icons, focus rings, and hit targets remain sharp.
- **Frosted.** The landing hero frame uses a single intentional blur over decorative media. Browsers outside the enabled Chromium path use a frosted navigation fallback when backdrop blur is supported.
- **Solid.** Documentation, onboarding, settings, chart and spreadsheet work areas, dense cards, confirmation and preview dialogs, popovers, tooltips, and status surfaces use an opaque surface.
- **None.** Icons, decorative media, structural wrappers, and inline content need no independent material.
- Reduced transparency, forced colors, and increased contrast select the opaque lens. Renderer setup failure falls back to blur or an opaque surface. Reduced motion pauses the scenic video and decorative effects. Firefox and WebKit fallback evidence is tracked independently. [Apple material guidance](https://developer.apple.com/design/human-interface-guidelines/materials) · [SVG displacement reference](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/feDisplacementMap)

## Web audit

| Component and route | Source | Current → target | Issue and severity | Fix or disposition | Status and evidence |
| --- | --- | --- | --- | --- | --- |
| App shell and deferred loading, all routes | `App.tsx` | None → none | Low · Spinner lacked a status label | Name the status and respect reduced motion | Fixed source-only · lazy-route shells traversed |
| Main nav, home | `pages/LandingPage.tsx` | Frosted → refractive | High · Blur-only floating navigation | Geometry-aware lens, contrast tint, focus rings and 40 px mobile menu button | Fixed verified · optics and home screenshots |
| Mobile menu and links, home | `pages/LandingPage.tsx` | Frosted → solid | High · Unnamed toggle, no Escape or focus return | Named disclosure and scrollable opaque menu with Escape and focus return | Fixed · mobile menu test |
| Hero, decorative video, badges, links, metrics | `pages/LandingPage.tsx`, `components/common/ScenicBackdrop.tsx` | Frosted/solid → frosted/solid/none | Medium · Dark gradient text and unnecessary blur outside hero | Brighten gradient, retain one intentional hero blur, stabilize metrics, gate decorative video and soften motion | Fixed · home screenshots |
| Product showcase, feature preview and extras, final CTA | `pages/LandingPage.tsx` | Frosted → solid | High · Stacked blur mislabeled as Liquid Glass, reduced contrast | Use stable surfaces, preserve active-card edge and hierarchy | Fixed · home screenshots and scroll sample |
| Query mockup, Excel mockup, chart selector, dashboard mockup, LLM picker, Sparkline | `pages/LandingPage.tsx` | Solid/none → solid/none | High · Query preview scrolled the page, unnamed action and faint text | Scroll only the transcript, label action and input, strengthen captions and active-chart contrast | Fixed · axe and landing scroll, data variants source-only |
| Circular gallery, home | `components/common/CircularGallery.tsx` | None → none / solid fallback | Medium · Offscreen rendering, global wheel and missing reduced-motion treatment | Suspend when offscreen and provide responsive static cards when reduced motion or WebGL failure applies | Fixed · fallback rendered, animated drag source-only |
| Click effects, home | `components/common/ClickSpark.tsx` | None → none | Low · Decorative canvas also mounted in reduced motion | Skip canvas in reduced motion and keep it inert | Fixed source-only · motion preference exercised |
| Scroll stack and items, home | `components/common/ScrollStack.tsx` | None → none | Medium · Consumers had two large simultaneous backdrop filters | Retain stack mechanics and replace consumer blur with opaque cards | Fixed · scroll frame sample and route |
| Border trail, home | `components/ui/BorderTrail.tsx` | None → none | Medium · Repeated SVG IDs and continuous animation under reduced motion | Use stable unique IDs and skip animation and size observation for reduced motion | Fixed · reduced-motion route, active trail source-only |
| Documentation header, reader, desktop nav mount and mobile drawer | `components/docs/DocsLayout.tsx` | Frosted → solid | High · Nested blur, inert-looking search affordance and unfocused drawer | Opaque reader, remove nonfunctional search lookalike, add skip target and native modal navigation | Fixed · docs shell, menu, Escape and focus return |
| Docs link list and selected state | `components/docs/DocsSidebar.tsx` | Frosted → solid | High · Missing color tokens, duplicate identity and active semantics | Shared popover, readable labels and aria-current | Fixed · docs routes and native drawer |
| Docs headings, prose, lists, tables, code, callouts and quotations | `components/docs/MDXComponents.tsx` | None/solid → none/solid | High · Required typography and border variables were undefined | Provide shared contrast and background tokens; preserve document scrolling and table overflow | Fixed · 32 docs page routes |
| Docs placeholder | `components/docs/ImagePlaceholder.tsx` | Solid → solid | Low · Inherits previously missing muted tokens | Inherit updated theme | Fixed · representative docs pages |
| Download cards and availability states | `pages/DownloadPage.tsx` | Solid blend → solid | Medium · Ad hoc transparency on dense status cards | Share opaque panel and keep available/unavailable behavior | Fixed · local HEAD fixture tests both outcomes |
| 404, 500, maintenance cards | `pages/NotFoundPage.tsx`, `pages/ServerErrorPage.tsx`, `pages/MaintenancePage.tsx` | Frosted → solid | Medium · Duplicated nested blur over moving video | Stable status panels and reduced-motion scenic treatment | Fixed · dedicated routes at three widths |
| Brand mark | `components/common/LogoMark.tsx` | None → none | None | Keep vector identity | Already correct · home and docs |
| Legacy shared card, badge and footer | `components/common/FeatureCard.tsx`, `components/common/SectionBadge.tsx`, `components/layout/Footer.tsx` | Solid/none → solid/none | None · No production imports | Source-only disposition for unused components | Not applicable · import search |
| Mount and styling layer | `main.tsx`, `index.css` | None → none | Medium · Missing tokens and unused pricing and blur rules | Import shared CSS, set dark color scheme, establish theme/focus styles and remove unused rules | Fixed · lint, build and route matrix |

### Documentation route coverage

Each article is material **none** over the opaque reader and uses solid code blocks and callouts where present. Sections inherit the repaired text/border tokens. See the desktop-width browser run for unique document routes and mobile/tablet screenshots for the shared layout.

| Area | Authored pages | Evidence |
| --- | --- | --- |
| `/docs/artifacts` | `ArtifactsOverviewPage.tsx`, `ChartsPage.tsx` | Browser route matrix |
| `/docs/chat` | `ChatOverviewPage.tsx`, `DebugInfoPage.tsx`, `ExportingPage.tsx`, `FileReferencesPage.tsx`, `ResultTablesPage.tsx`, `SavingQueriesPage.tsx` | Browser route matrix |
| `/docs/dashboards` | `BindingQueriesPage.tsx`, `CreatingDashboardPage.tsx`, `DashboardsOverviewPage.tsx`, `ExportingDashboardPage.tsx`, `LayoutPickerPage.tsx` | Browser route matrix |
| `/docs/data-sources` | `DataSourcesOverviewPage.tsx`, `ManagingFilesPage.tsx`, `UploadingPage.tsx` | Browser route matrix |
| `/docs/excel-editor` | `AIMutationsPage.tsx`, `ChangeStackPage.tsx`, `ExcelEditorOverviewPage.tsx`, `OpeningFilesPage.tsx`, `SavingChangesPage.tsx`, `ToolbarPage.tsx` | Browser route matrix |
| `/docs/getting-started` | `FirstLaunchPage.tsx`, `OverviewPage.tsx`, `QuickStartPage.tsx` | Browser route matrix |
| `/docs/saved-queries` | `FavoritesPage.tsx`, `SavedQueriesOverviewPage.tsx` | Browser route matrix |
| `/docs/settings` | `DataManagementPage.tsx`, `OllamaSetupPage.tsx`, `OpenAISetupPage.tsx`, `SettingsOverviewPage.tsx` | Browser route matrix |
| `/docs` | `pages/docs/DocsHomePage.tsx` | Docs screenshots and axe |
| Legacy sign-in routes | `/login`, `/auth/callback`, `/welcome` redirect from `App.tsx` | Download route verified through redirects |

## Desktop audit

| Component and route | Source | Current → target | Issue and severity | Fix or disposition | Status and evidence |
| --- | --- | --- | --- | --- | --- |
| Startup and renderer | `App.tsx`, `main.tsx` | Frosted/none → solid/none | Medium · Blurred startup indicator | Opaque loading surface and shared styling | Fixed source-only · renderer preview |
| Workspace route shell | `components/layout/AppShell.tsx` | Frosted → solid | High · Full-size blur under data and drawer focus could enter covered content | Opaque workspace, inert content while history drawer is open | Fixed · route matrix and drawer interaction |
| Sidebar, branded rail, active, hover and tooltips | `components/layout/Sidebar.tsx` | Frosted → refractive | High · Decorative pseudo glass and weak active border | Share renderer over workspace grid, explicit active contrast and scrollable short rail | Fixed · desktop preview screenshots, shared optical fixture |
| Onboarding and existing profiles | `pages/OnboardingPage.tsx` | Solid → solid | None · Readable opaque form | Preserve profile creation and entry | Already correct · real preview signup, existing-profile delete source-only |
| Chat route, transcript, loading, SQL and save overlays, floating question links and latest button | `pages/ChatPage.tsx` | Frosted/none → solid/none | High · Blur over transcript and diminished legibility | Opaque content and controls, shared keyboard-safe SQL and save dialogs, larger jump targets | Fixed · empty chat and shared dialog coverage; populated/provider-dependent branches source-only |
| Chat composer, source picker, introspection and suggested prompts | `components/chat/ChatInput.tsx`, `components/chat/ChatSourcesPicker.tsx`, `components/chat/ChatContextIndicator.tsx`, `components/chat/ChatEmptyState.tsx` | Frosted → solid | High · Low-contrast text entry and nested blur | Stable panel, select and keyboard focus colors | Fixed · empty/chat route, populated context source-only |
| Messages, metadata, result actions and typing | `components/chat/ChatMessage.tsx`, `components/chat/ChatMessageActions.tsx`, `components/chat/ChatMessageMeta.tsx`, `components/chat/TypingIndicator.tsx` | Frosted/solid/none → solid/none | Medium · Blurred result and busy layers | Opaque result panel and consistent scrim; preserve inline metadata | Fixed source-only · conditional results and retries |
| File autocomplete | `components/chat/FileAutocomplete.tsx` | Solid → solid | None | Keep high-contrast suggestions | Already correct source-only · populated file references |
| Feedback and regeneration dialogs | `components/chat/FeedbackModal.tsx`, `components/chat/RegenerateModal.tsx` | Frosted → solid | High · Missing modal semantics and invalid theme variables | Reuse keyboard-safe dialog, named fields and opaque theme | Fixed source-only · populated responses |
| Chart result configuration, spreadsheet preview table, chart renderer | `components/QueryResultPanel.tsx`, `components/ExcelPreviewGrid.tsx`, `components/charts/ChartRenderer.tsx` | Solid → solid | Medium · Shared select and preview needed predictable contrast | Use opaque dialog and select, preserve chart rendering and selection | Fixed via primitives · populated chart variations source-only |
| History drawer, search, loading, empty, matched and bookmarked rows | `drawers/HistoryDrawer.tsx`, `components/ui/Drawer.tsx` | Frosted → solid | High · Blurred popover and focus could remain behind panel | Opaque bounded drawer, scrim and keyboard focus return | Fixed · history toggle and empty state; populated searches source-only |
| Data source toolbar, filters, upload drop target, list and sticky table | `pages/DataSourcesPage.tsx` | Frosted/solid → solid | High · Sticky table header bled through and nested blur | Opaque table and dialogs, retain upload/source/API behavior | Fixed · local CSV import, populated table and preview, folder and URL tabs; drop/error branches source-only |
| Editor route, navigation and file selection | `pages/ExcelEditorPage.tsx`, `components/editor/EditorFileSelector.tsx`, `components/editor/EditorToolbar.tsx` | Frosted → solid | Medium · Toolbar and selector blur over dense controls | Opaque selector and theme-inheriting toolbar, solid save menus | Fixed · editor empty/file picker, live toolbar source-only |
| Editor grid, sheet tabs, diff, AI panel, change stack and loading | `components/editor/EditorGrid.tsx`, `components/editor/EditorSheetTabs.tsx`, `components/editor/EditorDiffTable.tsx`, `components/editor/EditorAIPanel.tsx`, `components/editor/EditorChangeStack.tsx` | Frosted/solid → solid | High · Sticky diff header lacked opaque separation | Restore solid sticky header and preserve Univer stylesheet and interactions | Fixed source-only · provider-backed AI preview and populated grid states |
| Dashboard list, detail, wizard and property panes | `pages/DashboardsPage.tsx`, `components/dashboard/DashboardList.tsx`, `components/dashboard/DashboardView.tsx`, `components/dashboard/DashboardWizard.tsx` | Frosted/solid → solid | Medium · Nested blur and narrow-width sidebar clipping | Use opaque panels, label controls, reserve space for sidebar toggle | Fixed · empty dashboard, configured views and wizard interactions separately tracked |
| Dashboard widget variants | `components/dashboard/widgets/ChartWidget.tsx`, `components/dashboard/widgets/GaugeWidget.tsx`, `components/dashboard/widgets/KpiWidget.tsx`, `components/dashboard/widgets/PlaceholderWidget.tsx`, `components/dashboard/widgets/TableWidget.tsx`, `components/dashboard/widgets/TextWidget.tsx` | Solid/none → solid/none | None · dense content | Keep widget surfaces opaque over the workspace; preserve semantic and chart rendering | Already correct source-only · populated layouts |
| Saved query sort, filters, and starred list | `pages/SavedQueriesPage.tsx` | Frosted → solid | Medium · Filters used unnecessary blur | Opaque panel, stable list and result dialog | Fixed · saved queries route, populated/failure states source-only |
| Artifacts and result dialog | `pages/ArtifactsPage.tsx` | Frosted → solid | Medium · Filter and preview chrome lacked material separation | Opaque filters and dialog, preserve chart/data preview branches | Fixed · empty route, selected artifact and error variants source-only |
| Appearance, behavior, destructive actions and data settings | `pages/SettingsPage.tsx` | Frosted → solid | High · Four controls lacked labels or clear focus; compact theme controls overflowed | Opaque panels, labels, focus and wrapping, selected theme exposed | Fixed · settings axe and populated controls |
| Models and chat instructions | `components/settings/ChatInstructionsSettings.tsx`, `components/settings/ModelSettings.tsx` | Frosted → solid | Medium · Text forms did not need translucency | Opaque sections and fields | Fixed · defaults; saved provider, key, model discovery and failures source-only |
| Native confirmations, prompts and base dialogs | `components/ui/AppDialogProvider.tsx`, `components/ui/dialog.tsx` | Frosted → solid | High · Blur in panel and scrim and viewport height risk | Opaque panel, consistent scrim, bounded height and retained modal focus | Fixed · confirmation, initial focus and Escape restoration; text-prompt branch source-only |
| Menus, submenus, select and sticky scroll buttons | `components/ui/dropdown-menu.tsx`, `components/ui/select.tsx` | Frosted → solid | Medium · Popup and scroll affordances blurred behind content | Opaque popup and selected controls | Fixed source-only for unexercised variants |
| Tooltip and toasts, provider | `components/ui/tooltip.tsx`, `components/ui/Toast.tsx`, `components/ui/ToastProvider.tsx` | Frosted → solid | Medium · Short messages used blur and fixed toast width | Opaque status layer and viewport-width cap | Fixed · settings and import toasts; remaining tooltip/severity variants source-only |
| Badge, buttons, segment and tabs | `components/ui/Badge.tsx`, `components/ui/button.tsx`, `components/ui/SegmentedControl.tsx`, `components/ui/tabs.tsx` | Solid/none → solid/none | None · Existing hierarchy and state | Keep primitives and active/disabled tokens | Already correct · representative default, disabled/error variants source-only |
| Loading placeholders | `components/skeletons/SkeletonArtifactCard.tsx`, `components/skeletons/SkeletonCard.tsx`, `components/skeletons/SkeletonChatMessage.tsx`, `components/skeletons/SkeletonQueryCard.tsx`, `components/skeletons/SkeletonRow.tsx`, `components/skeletons/SkeletonTable.tsx`, `components/skeletons/SkeletonText.tsx` | None/solid → none/solid | Low · Repeated shimmer under reduced motion | Keep shape and dimensions, disable decorative animation under reduced motion | Fixed source-only · network-delayed loading variants |
| Theme and legacy stylesheets | `index.css`, `styles/global.css`, `App.css` | None → none | Medium · Old blur tokens and two unused stylesheets | Centralize live materials and contrast tokens; inactive styles have no consumers | Fixed · CSS check/build; inactive styles source-only |
| Electron host and bridge | `../../electron/main.js`, `../../electron/preload.js` | None → none | None · Native chrome and API bridge provide no authored overlay materials | Review host paths without altering integrations | Source-only · browser preview integration exercised |

## Verification

### Browser and optical results

| Environment | Verified rendering | Coverage |
| --- | --- | --- |
| Playwright Chromium 159.0.8154.6, Linux | Actual backdrop refraction. Forced colors switched to opaque. | 40 website routes and redirects at 1440 × 900, six representative routes at 768 × 1024 and 390 × 844, and seven desktop workspace route families plus onboarding at all three sizes. Desktop covered light and dark. The website uses its existing dark theme. |
| Playwright Firefox 159.0, Linux | Frosted navigation and opaque forced-colors mode. | Live landing page and fallback checks. |
| Playwright WebKit 27.2, Linux container | Frosted navigation and opaque forced-colors mode. | Live landing page and fallback checks using the pinned local Playwright image. |

All browser screenshots used DPR 1. In the same live Chromium navigation element, the upper, center, and lower projected stripe edges moved **−10, 0, and +10 CSS px**. The clear control measured 0 px at each point and the blur-only control produced no sharp edge. The center tracked a subsequent 3 px background translation. The test checked the geometry refresh after resize and confirmed that the same foreground link occupied the same coordinates throughout. Natural page scroll and keyboard interaction were also exercised. The temporary high-contrast scene isolates the optical effect and removes the production tint for measurement.

The short headless landing scroll sample measured median/p95/worst frame intervals of **16.7/33.4/50.0 ms before** and **16.7/33.4/33.4 ms after**. This is a local synthetic sample with reduced motion and external assets blocked. GPU usage, memory and sustained frame rate were outside this measurement.

Axe reported zero violations in the final sampled landing, docs, desktop chat and settings views. The baseline detected an unnamed landing action and four unnamed settings controls. Manual screenshot inspection covered both desktop themes, mobile navigation, light confirmation, and a populated dark data preview. Keyboard checks verified Escape and focus return in the landing menu, docs drawer, desktop history, and confirmation dialog. The browser test imported a local CSV through the normal UI, opened its data preview, checked populated rows, saved a theme and dismissed a destructive confirmation without executing it.

### Checks and source changes

| Check | Result |
| --- | --- |
| `npm run lint`, `npm run format`, `npx --no-install tsc -b --noEmit`, `npm run build` in both frontends | Passed. Existing build notices concern desktop chunk size and the website’s Browserslist data age. |
| Biome on `ui-materials/` and the browser fixture | Passed. |
| React Doctor 0.9.23, local change scan against `origin/main` | No issues reported in either frontend. The optional remote score service was unavailable. |
| `make test` | 81 desktop backend tests passed. The web checkout has no backend tests directory. |
| Both preview Compose builds | Passed. The web development and merged production Compose definitions also passed quiet validation. |
| `git diff --check` | Passed. |

The renderer and shared stylesheet are in [ui-materials](../ui-materials/). The tables above list the component, route and stylesheet changes. Vite and TypeScript files in both frontends resolve the shared sources. Both preview definitions, the web development and production Compose files, and the two frontend Docker builds supply the same directory to BuildKit using a named context. Manifests and lockfiles are unchanged. The [verification script](../scripts/verify-liquid-glass.cjs) and [changelog](CHANGELOG_AI.md) document the tests and application changes.

### Visual evidence

- [Before and after](liquid-glass-evidence/before-after.jpg) shows the landing, documentation and desktop settings. The original landing could auto-scroll into the interactive sample during load.
- [Responsive views](liquid-glass-evidence/responsive.jpg) shows the mobile menu, docs drawer and small-viewport desktop renderer.
- [Desktop dialogs](liquid-glass-evidence/desktop-dialogs.jpg) shows the populated data preview and light confirmation.
- [Geometry-dependent displacement](liquid-glass-evidence/refraction.png) compares the unfiltered reference, blur, optical mode and shifted source.
- [Firefox and WebKit frost](liquid-glass-evidence/browser-fallbacks.jpg) and [forced-colors opacity](liquid-glass-evidence/opaque-forced-colors.png) show the two fallback materials.

### Reproduce locally

Build both frontends. Provide Playwright and its browser binaries from an existing installation. `SHEETMIND_AXE` can point to an existing `axe.min.js` for the four sampled axe checks. The desktop harness starts the repository preview server against disposable data and exercises the normal API. By default it selects the desktop backend’s local virtual environment. Browser requests stay on loopback.

```sh
npm run build --prefix web-application/frontend
npm run build --prefix desktop-application/frontend
SHEETMIND_PLAYWRIGHT=/path/to/playwright \
SHEETMIND_AXE=/path/to/axe.min.js \
SHEETMIND_GLASS_EVIDENCE=/tmp/sheetmind-glass-evidence \
node scripts/verify-liquid-glass.cjs
```

For comparison, set `SHEETMIND_BASELINE_WEB` and `SHEETMIND_BASELINE_DESKTOP` to production builds of the baseline. `SHEETMIND_OPTICS_ONLY`, `SHEETMIND_WEB_ONLY`, `SHEETMIND_DESKTOP_ONLY` and `SHEETMIND_WEBKIT_ONLY` narrow the run when needed.

### Verification limits

The full route matrix used Chromium. The Firefox and WebKit runs covered the fallback path on the landing page. Native Safari and iOS, packaged Electron, GPU performance, arbitrary OS preference propagation, and production media/CDN performance remain unverified. The website currently exposes a dark presentation, while the desktop preview supports both themes. The matrix used an isolated local backend and sampled interactive states. Provider-backed conversations and models, populated dashboard widgets and workbook mutation variants retain the source-only dispositions listed above.

### File inventory

<details>
<summary>67 modified or added files</summary>

```text
M desktop-application/Dockerfile.preview
M desktop-application/compose.preview.yml
M desktop-application/frontend/src/App.tsx
M desktop-application/frontend/src/components/chat/ChatContextIndicator.tsx
M desktop-application/frontend/src/components/chat/ChatEmptyState.tsx
M desktop-application/frontend/src/components/chat/ChatInput.tsx
M desktop-application/frontend/src/components/chat/ChatMessage.tsx
M desktop-application/frontend/src/components/chat/ChatSourcesPicker.tsx
M desktop-application/frontend/src/components/chat/FeedbackModal.tsx
M desktop-application/frontend/src/components/chat/RegenerateModal.tsx
M desktop-application/frontend/src/components/dashboard/DashboardWizard.tsx
M desktop-application/frontend/src/components/editor/EditorDiffTable.tsx
M desktop-application/frontend/src/components/editor/EditorFileSelector.tsx
M desktop-application/frontend/src/components/editor/EditorToolbar.tsx
M desktop-application/frontend/src/components/layout/AppShell.tsx
M desktop-application/frontend/src/components/layout/Sidebar.tsx
M desktop-application/frontend/src/components/settings/ChatInstructionsSettings.tsx
M desktop-application/frontend/src/components/settings/ModelSettings.tsx
M desktop-application/frontend/src/components/ui/AppDialogProvider.tsx
M desktop-application/frontend/src/components/ui/Drawer.tsx
M desktop-application/frontend/src/components/ui/Toast.tsx
M desktop-application/frontend/src/components/ui/dialog.tsx
M desktop-application/frontend/src/components/ui/dropdown-menu.tsx
M desktop-application/frontend/src/components/ui/select.tsx
M desktop-application/frontend/src/components/ui/tooltip.tsx
M desktop-application/frontend/src/index.css
M desktop-application/frontend/src/main.tsx
M desktop-application/frontend/src/pages/ArtifactsPage.tsx
M desktop-application/frontend/src/pages/ChatPage.tsx
M desktop-application/frontend/src/pages/DashboardsPage.tsx
M desktop-application/frontend/src/pages/DataSourcesPage.tsx
M desktop-application/frontend/src/pages/ExcelEditorPage.tsx
M desktop-application/frontend/src/pages/SavedQueriesPage.tsx
M desktop-application/frontend/src/pages/SettingsPage.tsx
M desktop-application/frontend/tsconfig.app.json
M desktop-application/frontend/vite.config.ts
M docs/CHANGELOG_AI.md
M web-application/compose.preview.yml
M web-application/docker-compose.prod.yml
M web-application/docker-compose.yml
M web-application/frontend/Dockerfile
M web-application/frontend/src/App.tsx
M web-application/frontend/src/components/common/CircularGallery.tsx
M web-application/frontend/src/components/common/ClickSpark.tsx
M web-application/frontend/src/components/docs/DocsLayout.tsx
M web-application/frontend/src/components/docs/DocsSidebar.tsx
M web-application/frontend/src/components/ui/BorderTrail.tsx
M web-application/frontend/src/index.css
M web-application/frontend/src/main.tsx
M web-application/frontend/src/pages/DownloadPage.tsx
M web-application/frontend/src/pages/LandingPage.tsx
M web-application/frontend/src/pages/MaintenancePage.tsx
M web-application/frontend/src/pages/NotFoundPage.tsx
M web-application/frontend/src/pages/ServerErrorPage.tsx
M web-application/frontend/tsconfig.app.json
M web-application/frontend/vite.config.ts
A docs/liquid-glass-audit.md
A docs/liquid-glass-evidence/before-after.jpg
A docs/liquid-glass-evidence/browser-fallbacks.jpg
A docs/liquid-glass-evidence/desktop-dialogs.jpg
A docs/liquid-glass-evidence/opaque-forced-colors.png
A docs/liquid-glass-evidence/refraction.png
A docs/liquid-glass-evidence/responsive.jpg
A scripts/verify-liquid-glass.cjs
A ui-materials/materials.css
A ui-materials/refraction.ts
A web-application/frontend/src/components/common/ScenicBackdrop.tsx
```

</details>
