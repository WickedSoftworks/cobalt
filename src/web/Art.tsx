import { icons } from "./icons/index.ts";

type Name = keyof typeof icons;
/** First match wins, so the specific names come before the general ones. */
const RULES: [RegExp, Name][] = [
  [/^honey$/i, "honey"], [/balloon/i, "balloon"],
  // Planters
  [/petal planter|^petal$/i, "petal"], [/pesticide/i, "lab"], [/hydroponic/i, "droplet"], [/heat.treated/i, "fire"], [/of plenty/i, "glowstar"],
  [/candy/i, "candy"], [/plastic/i, "bucket"], [/red clay/i, "brick"], [/ticket/i, "ticket"], [/planter|clay|tacky|paper/i, "potted"],
  // Bugs
  [/ladybug/i, "ladybug"], [/beetle/i, "beetle"], [/mantis/i, "mantis"], [/scorpion/i, "scorpion"], [/werewolf/i, "wolf"], [/vicious|vic /i, "wasp"], [/^spider bug$/i, "spider"],
  // Quest givers and morphs
  [/polar/i, "polar"], [/panda/i, "panda"], [/science/i, "lab"], [/bear/i, "bear"], [/\bbee\b/i, "bee"],
  // Fields
  [/sunflower/i, "sunflower"], [/dandelion/i, "blossom"], [/mushroom/i, "mushroom"], [/blue flower/i, "hyacinth"], [/clover/i, "clover"], [/strawberry/i, "strawberry"],
  [/spider/i, "web"], [/bamboo/i, "bamboo"], [/pineapple/i, "pineapple"], [/stump/i, "stump"], [/cactus/i, "cactus"], [/pumpkin/i, "pumpkin"], [/pine tree/i, "pine"],
  [/rose/i, "rose"], [/mountain/i, "mountain"], [/pepper/i, "pepper"], [/coconut/i, "coconut"],
  // Buffs, abilities, dispensers
  [/haste/i, "running"], [/pop star/i, "star"], [/petal storm/i, "petal"], [/diamond/i, "gem"], [/bubble/i, "bubbles"], [/shield/i, "shield"],
  [/clock/i, "clock"], [/glue/i, "jar"], [/disconnect/i, "plug"], [/quest/i, "scroll"], [/^kills?$/i, "bug"],
];

/** Art too dark to read on the dark theme. */
const DARK = new Set<Name>(["spider", "scorpion", "plug"]);

/** Finished art for a game thing. Decorative: its name is always written beside it. */
export function Art({ of, size = 20 }: { of: string; size?: number }) {
  if (/unknown|not recorded|^no field/i.test(of)) return <i className="shrink-0" style={{ width: size }} />;
  const name = RULES.find(([r]) => r.test(of))?.[1] ?? "parcel";
  return <img src={icons[name]} alt="" width={size} height={size} className={`shrink-0 ${DARK.has(name) ? "lift" : ""}`} />;
}
