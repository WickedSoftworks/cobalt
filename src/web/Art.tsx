import { PlugsIcon } from "@phosphor-icons/react/dist/csr/Plugs";
import { icons } from "./icons/index.ts";

type Name = keyof typeof icons;
/** First match wins, so the specific names come before the general ones. */
const RULES: [RegExp, Name][] = [
  [/^honey$/i, "honey"], [/balloon/i, "balloon"], [/^kills?$/i, "kills"], [/^quest/i, "quest"],
  [/^comforting/i, "nectar-comforting"], [/^invigorating/i, "nectar-invigorating"], [/^motivating/i, "nectar-motivating"], [/^refreshing/i, "nectar-refreshing"], [/^satisfying/i, "nectar-satisfying"],
  // Planters
  [/blue clay/i, "planter-blue-clay"], [/red clay/i, "planter-red-clay"], [/of plenty/i, "planter-plenty"], [/heat.treated/i, "planter-heat-treated"],
  [/tacky/i, "planter-tacky"], [/pesticide/i, "planter-pesticide"], [/hydroponic/i, "planter-hydroponic"], [/petal planter|^petal$/i, "planter-petal"],
  [/candy planter|^candy$/i, "planter-candy"], [/^plastic/i, "planter-plastic"], [/^paper/i, "planter-paper"], [/festive/i, "planter-festive"],
  [/sticker planter/i, "planter-sticker"], [/ticket planter/i, "planter-ticket"], [/planter/i, "planter-plastic"],
  // Mobs
  [/ladybug/i, "ladybug"], [/king beetle/i, "king-beetle"], [/beetle/i, "beetle"], [/mantis/i, "mantis"], [/scorpion/i, "scorpion"], [/werewolf/i, "werewolf"], [/^spider bug$/i, "spider"],
  [/vicious/i, "vicious"], [/tunnel bear/i, "tunnel-bear"], [/coconut crab/i, "coconut-crab"], [/stump snail/i, "stump-snail"], [/commando/i, "commando"], [/mondo/i, "mondo"], [/stick bug/i, "stick-bug"],
  // Quest givers
  [/morph/i, "bear-morph"], [/black bear/i, "bear-black"], [/mother bear/i, "bear-mother"], [/brown bear/i, "bear-brown"], [/panda/i, "bear-panda"], [/polar/i, "bear-polar"],
  [/science/i, "bear-science"], [/dapper/i, "bear-dapper"], [/spirit bear/i, "bear-spirit"], [/bucko/i, "bucko"], [/riley/i, "riley"], [/honey bee/i, "honey-bee"], [/\bbee\b/i, "bee"],
  // Buffs, abilities, dispensers
  [/haste/i, "haste"], [/pop star/i, "pop-star"], [/petal storm/i, "petal-storm"], [/diamond drain/i, "diamond-drain"], [/bubble bomb/i, "bubble-bomb"], [/coco\w* shield/i, "coco-shield"],
  [/wealth clock/i, "wealth-clock"], [/glue/i, "glue"], [/robo pass/i, "robo-pass"], [/ant pass/i, "ant-pass"], [/ticket/i, "ticket"], [/royal jelly/i, "royal-jelly"], [/treat/i, "treat"],
  [/blueberry/i, "blueberry"], [/strawberry dispenser/i, "strawberry"], [/coconut dispenser/i, "coconut"], [/gumdrop/i, "gumdrops"], [/sticker/i, "sticker"],
  // Fields
  [/sunflower/i, "field-sunflower"], [/dandelion/i, "field-dandelion"], [/mushroom/i, "field-mushroom"], [/blue flower/i, "field-blue-flower"], [/clover/i, "field-clover"],
  [/strawberry/i, "field-strawberry"], [/spider/i, "field-spider"], [/bamboo/i, "field-bamboo"], [/pineapple/i, "field-pineapple"], [/stump/i, "field-stump"], [/cactus/i, "field-cactus"],
  [/pumpkin/i, "field-pumpkin"], [/pine tree/i, "field-pine-tree"], [/rose/i, "field-rose"], [/mountain/i, "field-mountain-top"], [/pepper/i, "field-pepper"], [/coconut/i, "field-coconut"], [/^ant\b/i, "field-ant"],
];

/** Art too dark to read on the dark theme, so it gets a light outline there. */
const DARK = new Set<Name>(["spider", "beetle", "ladybug", "bear-black", "tunnel-bear", "werewolf", "stick-bug", "vicious", "bee"]);

export const artFor = (of: string): Name => RULES.find(([r]) => r.test(of))?.[1] ?? "present";

/** The game's own art for a game thing. Decorative: its name is always written beside it. */
export function Art({ of, size = 20 }: { of: string; size?: number }) {
  if (/unknown|not recorded|^no field/i.test(of)) return <i className="shrink-0" style={{ width: size }} />;
  if (/disconnect/i.test(of)) return <PlugsIcon weight="fill" size={size} className="shrink-0 text-dim" aria-hidden />; // the game has no icon for this
  const name = artFor(of);
  return <img src={icons[name]} alt="" width={size} height={size} className={`shrink-0 ${DARK.has(name) ? "lift" : name.startsWith("nectar-") ? "ink" : ""}`} />;
}
