# Design System Specification

## 1. Overview & Creative North Star: "The Guided Sanctuary"
In an industry dominated by clinical utility and high-stress alerts, this design system reimagines the navigation experience as a protective, calming environment. Our Creative North Star is **The Guided Sanctuary**. 

We move away from the rigid, "grid-locked" patterns of traditional mapping apps. Instead, we embrace a layout that feels organic and editorial. By utilizing intentional asymmetry, overlapping frosted surfaces, and a sophisticated typography scale, we create a sense of "layered protection." This system doesn't just show a route; it provides a digital "home" for the commuter, lowering the cognitive load through tonal depth rather than structural noise.

## 2. Colors: Tonal Depth & Soul
This palette rejects the harshness of pure black and high-contrast separators. It is built on a foundation of "Atmospheric Blues" and "Organic Accents."

### The "No-Line" Rule
**Explicit Instruction:** Designers are prohibited from using 1px solid borders to define sections or containers. 
Boundaries must be established exclusively through background color shifts. For example, a `surface-container-low` component should sit on a `surface` background to define its edge. This creates a softer, more premium interface that feels "carved" rather than "drawn."

### Surface Hierarchy & Nesting
Treat the UI as a physical stack of semi-transparent materials.
- **Base Layer:** `surface` (#f7f9ff).
- **Secondary Tier:** `surface_container_low` (#edf4ff) for subtle grouping.
- **Focus Tier:** `surface_container_highest` (#d1e4fb) for active or high-priority interaction zones.
- **Nesting:** To create depth, nest a `surface_container_lowest` (#ffffff) card inside a `surface_container` (#e3efff) section.

### The "Glass & Gradient" Rule
To elevate the experience beyond standard flat UI, floating navigation modules (like turn-by-turn cards) must use **Glassmorphism**. Combine `surface_container_highest` at 70% opacity with a `backdrop-filter: blur(24px)`. 

### Signature Textures
Main CTAs and Hero backgrounds should utilize subtle linear gradients. Use a transition from `primary` (#005da7) to `primary_container` (#2976c7) at a 135-degree angle. This provides a visual "soul" and a tactile, pillowy quality that flat fills lack.

## 3. Typography: Authority Through Softness
The system pairs the architectural precision of **Plus Jakarta Sans** for displays with the hyper-legibility of **Inter** for utility.

- **Display & Headlines (Plus Jakarta Sans):** These are our "Editorial Voices." Use `display-lg` to `headline-sm` with slightly tighter letter-spacing (-0.02em) to create a confident, modern presence.
- **Body & Labels (Inter):** These are our "Utility Voices." `body-lg` is the workhorse for instructions. Use `label-md` for metadata, ensuring high-contrast `on_surface_variant` (#414751) is used for readability.
- **Hierarchy Logic:** Large headlines provide an immediate sense of "where I am," while the rounded nature of the fonts maintains the "friendly" brand promise.

## 4. Elevation & Depth: Tonal Layering
Traditional drop shadows are replaced by **Ambient Diffusion**.

- **The Layering Principle:** Instead of shadows, use the color tokens. Place `surface_container_lowest` (#ffffff) elements on a `surface_container_low` (#edf4ff) background to imply height.
- **Ambient Shadows:** When a shadow is necessary (e.g., a floating Action Button), use a blur value of `32px` or higher. The shadow color must be a tinted version of `on_surface` at 6% opacity, creating a soft glow rather than a dark stain.
- **The "Ghost Border" Fallback:** If a layout absolutely requires an edge for accessibility (e.g., in high-glare environments), use the `outline_variant` (#c1c7d3) at **15% opacity**. Never use a 100% opaque border.

## 5. Components

### Buttons: The Tactile Pill
- **Primary:** Use `primary` (#005da7) with `on_primary` (#ffffff) text. Corners must be `full` (9999px). 
- **Secondary:** Use `secondary_container` (#83fba5) for "Safe" actions (e.g., "Start Route"). 
- **Tertiary:** Use `surface_container_high` with a subtle glass effect for non-critical actions.
- **Interaction:** On hover/press, shift to `primary_fixed_dim`.

### Cards: The Floating Sheet
Cards must use `xl` (3rem) corner radius. Forbid the use of divider lines. Separate content using vertical white space (32px or 48px from the spacing scale) or by nesting a `surface_container_low` block inside the card.

### Navigation Progress: The Serene Path
Progress bars should use the `secondary` (#006d36) color with a `secondary_fixed` background. The leading edge of the progress bar should have a subtle outer glow to represent movement and "energy."

### Input Fields: The Recessed Well
Text inputs should not look like boxes. Use `surface_container_low` with a `md` (1.5rem) radius and a bottom-weighted `outline_variant` (at 20% opacity) to create a "well" effect.

### Chips: Filter & Action
- **Selection Chips:** Use `primary_container` when selected.
- **Design Note:** Use `full` radius only. These should look like smooth river stones.

## 6. Do's and Don'ts

### Do:
- **Use "Breathing Room":** If you think there is enough whitespace, add 16px more. Serenity comes from lack of clutter.
- **Embrace Asymmetry:** Place map controls off-center or in floating glass "islands" to break the feeling of a rigid software template.
- **Use Warm Grays:** Only use `on_surface` (#091d2e) for text; never use pure black #000000.

### Don't:
- **Don't use Dividers:** Never use a horizontal line to separate list items. Use a 12px gap and a background color shift on hover.
- **Don't use "Sharp" Corners:** Nothing in this system should have a radius smaller than `sm` (0.5rem).
- **Don't use High-Contrast Red:** For errors, use the `error` (#ba1a1a) token sparingly. Our goal is to alert the user without inducing panic. Use `tertiary` (Amber) for warnings to maintain a "calmly informed" state.

### Accessibility Note:
While we use soft tones, ensure all text on `surface` tiers maintains a 4.5:1 contrast ratio by utilizing the `on_surface` and `on_surface_variant` tokens correctly.