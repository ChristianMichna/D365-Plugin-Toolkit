---
name: no-slop-ui
description: The design rules that keep our PPTB tools from looking generated. Use before you change anything a user sees (CSS, components, texts, empty and error states, mockups) and when you judge a screen.
---

# No slop in the interface

Our tools are workplaces for Dynamics 365 developers who spend hours in them. They look generated as soon as a default sits where nobody decided anything. The
fix is never another fashion, it is a decision that comes from the task. This file is the same in all our tools; change it in all of them.

## What is decided and stays

Christian chose the look. Refine it, never replace it on your own. Another accent, another font, other shapes or another layout need mockups he has seen first.

- Plus Jakarta Sans for everything people read, IBM Plex Mono only for what is code: logical names, ids, FetchXML, C#, commands.
- One accent (indigo). Neutral greys in the dark look. Panels with a 14 to 16px radius over the work surface.
- The dot grid belongs to a canvas on which things are placed. A page without a canvas has no dots.
- Icons of customized buttons are the real ones from the environment. Our own icons are only for our own interface.

## Before you write

1. Read `DESIGN.md` if the repo has one, the theme file and the component next to the one you change. An existing class beats a new one.
2. Say in one sentence what the user comes to this screen to do. That gets the most weight, and there is one primary button at most.
3. Look at the screen as it is now, at 1280x800, in every look the tool has.

## Tells, and what to do instead

**Chrome**

- Tracked capitals or small caps as labels: sentence case in the body font, a step smaller.
- Mono for counts, badges, buttons or plain words: the body font.
- A label above a heading that repeats it, numbers 01/02/03 on things that are no sequence: delete them.
- Boxes in boxes: one level of containment. A button inside a bar needs no border of its own; a list row needs no card.
- A coloured stripe on one side of a rounded box: tint the whole row instead.
- Glow or a soft ring around a selected thing: the border in the accent is enough. Keyboard focus keeps its outline.
- An icon in a tinted square: the icon alone. A tint needs a meaning.

**Colour and state**

- The accent marks what can be done or what is selected. Not "required", not counts, not decoration.
- Chip soup: a chip only for a state that differs from row to row and that the user acts on. What is true for all rows, or is the normal case, is not worth
  a mark. Two chips on one row are one too many.
- Green for "nothing is wrong" on every row says nothing. Show the exception.
- Never colour alone: a state has a word or an icon as well.
- Gradients, glass, blurred blobs, coloured shadows: never.

**Layout**

- Everything equally loud: shrink the screenshot to a quarter. If nothing stands out, or three things do, change the weights.
- Rows of number tiles, a dashboard nobody asked for, equal cards with icon, title and one line: show the thing itself.
- The same gap everywhere: tight inside a group, clearly wider between groups.
- A half-empty panel that only waits: say what will appear there and how, in one line.

**Motion**

- Only to show what changed, 100 to 200ms, without bounce, gone under reduced motion. No entrances, no hover lift on things that cannot be clicked.

**Words**

- Say what happens. Buttons are verb and object ("Create bulk-delete job"), never "Submit" or "Get started".
- Errors say what failed, why, and what to do next. Never "Something went wrong".
- Empty states name the next step, without cheering and without an illustration.
- No sparkle for AI, no emoji, no arrows glued to button texts, no "seamless", "powerful" or "effortless". An arrow between two names that are linked is fine.
- English and German are both written, not translated word by word. Check that the German text fits.

## Do not trade one default for another

Cream with terracotta, near-black with acid green, a serif for elegance, hairline rules everywhere, big type for its own sake: these are the same reflex one
step later. If you would do it on any other screen too, it is not a decision. Familiar controls are good: a tool may be plain, it may not be careless.

## Afterwards

1. `npm run check`. Stylelint refuses the tells it can see in CSS (capitals, tracking, blur, gradient text, `transition: all`). Do not disable a rule to get through.
2. Take screenshots of every state you touched, also hover, focus, empty, error and the longest German text, at 1280x800.
3. Let a fresh `design-critic` agent look at them.

## Where this comes from

Own words, based on what these skills collect, read on 2026-12-27: avoid-ai-design (github.com/funboy322/avoid-ai-design, MIT), Impeccable
(github.com/pbakaus/impeccable, Apache 2.0), Hallmark (github.com/nutlope/hallmark, MIT) and Taste Skill (github.com/leonxlnx/taste-skill, MIT). Their scripts
are not used here.
