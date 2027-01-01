function collection(id, name, entries) {
  return { id, name, items: entries.map(([key,label,emoji,words]) => ({
    id: id + "." + key, name: label, emoji, type: "sticker",
    keywords: [name,emoji,words].join(" ").toLowerCase(),
    url: "/stickers/" + id + "/" + key + ".webp",
  })) };
}

const birthday = collection("birthday","Happy Birthday",[
  ["cake","Happy Birthday!","🎂","hbd cake janamdin mubarak"],
  ["gift","For You!","🎁","gift present surprise happy"],
  ["candle","Make a Wish","🕯️","candles wishes flame light"],
  ["balloons","HBD!","🎈","balloons party celebrate 🥳"],
  ["cupcake","Treat Please!","🧁","sweet party do cake treat"],
  ["crown","Birthday Boss","👑","king queen prince princess royal"],
  ["party","Party Time!","🎉","popper confetti hooray yay 🥳"],
  ["star","Shine On!","🌟","star sparkle bright best wishes"],
  ["disco","Let's Dance","🪩","disco dance music party night 🕺"],
  ["calendar","Your Day!","📅","calendar save the date special day"],
]);

const anniversary = collection("anniversary","Anniversary",[
  ["hearts","Happy Anniversary","💞","couple hearts wedding shaadi marriage ❤️"],
  ["rings","Forever","💍","rings engagement wedding proposal"],
  ["letter","Love You!","💌","love letter valentine kiss ❤️"],
  ["glasses","Cheers!","🥂","toast glasses celebration"],
  ["flowers","With Love","💐","bouquet roses mothers day thank you"],
  ["lock","My Person","🔐","locked heart key partner forever"],
  ["swans","Soulmates","🦢","pair swans together romance"],
  ["moon","To the Moon","🌙","love you stars night"],
  ["toast","Better Together","🍞","bread toast pair best friends friendship day"],
  ["birds","Still Crushing","🐦","lovebirds birds cute crush"],
]);

const festivals = collection("festivals","Festivals",[
  ["diwali","Happy Diwali","🪔","deepavali diya light dipawali shubh"],
  ["holi","Happy Holi","🎨","colours colors gulal rang"],
  ["eid","Eid Mubarak","🌙","ramadan moon star"],
  ["xmas","Merry Christmas","🎄","christmas tree xmas santa"],
  ["newyear","Happy New Year","🎆","nye midnight clock fireworks"],
  ["rakhi","Happy Rakhi","🪢","raksha bandhan brother sister"],
  ["kite","Sankranti","🪁","makar kite uttarayan lohri"],
  ["pumpkin","Boo!","🎃","halloween spooky pumpkin trick treat"],
  ["dhol","Baisakhi","🥁","vaisakhi dhol drum punjab bhangra"],
  ["modak","Ganpati Bappa","🙏","ganesh chaturthi morya modak"],
]);

const animals = collection("animals","Animals",[
  ["dog","Best Bud!","🐶","puppy dog friend woof bestie"],
  ["cat","Meow","🐱","cat kitten kitty grumpy"],
  ["panda","Bear Hug","🐼","panda bamboo cuddles hugs"],
  ["bunny","Hi There!","🐰","rabbit bunny hello ears 👋"],
  ["lion","Roar!","🦁","lion brave king jungle"],
  ["koala","Five More Mins","🐨","koala nap sleepy tired 😴"],
  ["duck","Quack!","🐥","duck chick yellow squeak"],
  ["fox","Hehe","🦊","fox sly clever funny giggle 😂"],
  ["penguin","Chill","🐧","penguin ice winter cold"],
  ["bear","Papa Bear","🐻","dad fathers day daddy bear"],
]);

const trending = collection("trending","Trending",[
  ["fire","On Fire!","🔥","lit fire hype awesome hot"],
  ["glasses","Slay!","😎","glasses cool shades swag"],
  ["tea","Spill the Tea","☕","chai gossip drama news"],
  ["skull","I'm Dead","💀","dying funny lol lmao 😂"],
  ["mushroom","Sus","🍄","suspicious side eye doubt"],
  ["cap","No Cap","🧢","real true facts honestly"],
  ["battery","Social Battery","🪫","low energy tired introvert drained"],
  ["trophy","Big W","🏆","win winner congrats achievement success graduation"],
  ["bread","Cooked","🍳","cooked burnt toast oops done"],
  ["star","Main Character","⭐","star iconic legend vibe mood"],
]);

export const occasionPacks = [birthday, anniversary, festivals, animals, trending];

const byId = new Map(occasionPacks.flatMap(pack => pack.items.map(item => [item.id,item])));
export const importantDays = {
  id:"important", name:"Important Days",
  items:["birthday.calendar","birthday.cake","anniversary.hearts","anniversary.rings",
    "anniversary.letter","anniversary.flowers","anniversary.toast","animals.bear",
    "trending.trophy","festivals.newyear"].map(id => byId.get(id)),
};
for (const item of importantDays.items) item.keywords += " important days milestone";
