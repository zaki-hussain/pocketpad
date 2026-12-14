// Words and prompts for the drawing games (PLAN 6.7). Plain data, no logic.
//
// Every entry is family-friendly and drawable, written as it is shown on
// screen: lowercase. Sketch & Guess words are one to three words; prompts are up
// to five words (Copycat) or six (Doodle Telephone). Games compare guesses
// without case, spaces or punctuation, so spelling variants are not needed.
// No duplicates within a list, nor across the Sketch & Guess levels.
//
// Written by the content writer; tests/games/doodle-words.test.ts checks the
// rules above. Nothing tied to a brand, book, film or character.

/**
 * Sketch & Guess: the artist privately picks one of three words, one from each
 * level, then draws it while everyone guesses.
 *   easy:   one concrete thing anyone can draw in a minute (cat, house)
 *   medium: trickier things, or two words (traffic light, snowman)
 *   hard:   actions, places and scenes that still draw well (sleepwalking, campfire)
 */
export const SKETCH_WORDS: {
  readonly easy: readonly string[];
  readonly medium: readonly string[];
  readonly hard: readonly string[];
} = {
  easy: [
    // animals
    'cat', 'dog', 'fish', 'bird', 'cow', 'pig', 'duck', 'frog', 'snake', 'mouse', 'horse', 'sheep', 'rabbit',
    'owl', 'bee', 'snail', 'turtle', 'lion', 'elephant', 'giraffe', 'monkey', 'penguin', 'crab', 'whale',
    'octopus', 'butterfly', 'chicken', 'bear', 'fox', 'zebra', 'tiger', 'shark', 'dolphin', 'worm', 'ant',
    'panda', 'dinosaur', 'starfish', 'caterpillar', 'jellyfish', 'parrot', 'camel', 'unicorn', 'teddy bear',
    'seal',
    // food
    'apple', 'banana', 'pear', 'cherry', 'strawberry', 'lemon', 'orange', 'watermelon', 'pineapple', 'carrot',
    'mushroom', 'pizza', 'cake', 'cookie', 'doughnut', 'egg', 'cheese', 'bread', 'ice cream', 'lollipop',
    'popcorn', 'cupcake', 'pie', 'potato', 'tomato', 'sausage', 'pancake', 'onion', 'pumpkin', 'sandwich',
    'burger', 'hot dog', 'peanut',
    // getting about
    'car', 'bus', 'train', 'boat', 'plane', 'rocket', 'bike', 'helicopter', 'tractor', 'skateboard',
    'scooter',
    // things to wear and carry
    'hat', 'shoe', 'sock', 'glove', 'scarf', 'dress', 'crown', 'boot', 'skirt', 'glasses', 'sunglasses',
    'tie', 'bow tie', 'shorts', 'party hat', 'backpack', 'suitcase',
    // around the house
    'key', 'clock', 'watch', 'phone', 'book', 'pencil', 'scissors', 'cup', 'spoon', 'fork', 'bowl', 'map',
    'bottle', 'jar', 'chair', 'table', 'bed', 'door', 'window', 'lamp', 'candle', 'bell', 'broom', 'mop',
    'hammer', 'ladder', 'bucket', 'box', 'basket', 'barrel', 'envelope', 'camera', 'laptop', 'television',
    'radio', 'pillow', 'button', 'comb', 'toothbrush', 'ruler', 'crayon', 'paintbrush', 'teapot', 'magnet',
    'light bulb', 'rubber duck',
    // play
    'ball', 'basketball', 'kite', 'balloon', 'umbrella', 'drum', 'guitar', 'whistle', 'robot', 'alien',
    'flag', 'tent', 'trophy', 'medal', 'diamond', 'anchor', 'wheel', 'feather', 'shell', 'swing', 'bench',
    // outdoors
    'star', 'moon', 'sun', 'cloud', 'rainbow', 'tree', 'palm tree', 'flower', 'sunflower', 'rose', 'leaf',
    'acorn', 'mountain', 'volcano', 'island', 'snowflake', 'raindrop', 'lightning', 'cactus', 'planet',
    'nest',
    // buildings
    'house', 'castle', 'igloo', 'pyramid', 'fence', 'sandcastle',
  ],
  medium: [
    'traffic light', 'snowman', 'lighthouse',
    // animals
    'hedgehog', 'kangaroo', 'crocodile', 'squirrel', 'flamingo', 'seahorse', 'dragon', 'lobster', 'koala',
    'sloth', 'peacock', 'swan', 'goat', 'deer', 'donkey', 'hippo', 'rhino', 'polar bear', 'beaver', 'walrus',
    'beetle', 'dragonfly', 'llama', 'ostrich', 'lizard', 'eagle', 'woodpecker', 'toucan', 'moose', 'tadpole',
    'seagull', 'pelican', 'narwhal', 'reindeer', 'pufferfish', 'meerkat', 'gorilla', 'anteater', 'platypus',
    'hummingbird', 'pigeon', 'squid', 'badger', 'otter', 'hamster', 'porcupine',
    // food
    'coconut', 'avocado', 'broccoli', 'pretzel', 'taco', 'sushi', 'spaghetti', 'milkshake', 'honey',
    'birthday cake', 'gingerbread man', 'waffle', 'croissant', 'hot chocolate', 'marshmallow', 'lunchbox',
    'fruit bowl', 'teacup', 'banana split',
    // music
    'piano', 'trumpet', 'violin', 'saxophone', 'harp', 'xylophone', 'tambourine', 'microphone', 'headphones',
    'megaphone',
    // around the house
    'kettle', 'fridge', 'toaster', 'microwave', 'blender', 'washing machine', 'vending machine', 'toothpaste',
    'sponge', 'padlock', 'paperclip', 'battery', 'stapler', 'pencil sharpener', 'cheese grater',
    'alarm clock', 'grandfather clock', 'hourglass', 'stopwatch', 'bookshelf', 'bunk bed', 'rocking chair',
    'chandelier', 'fireplace', 'frying pan', 'rolling pin', 'whisk', 'remote control', 'piggy bank',
    'lantern', 'binoculars', 'telescope', 'microscope', 'magnifying glass', 'globe', 'satellite', 'toolbox',
    // things to wear and carry
    'baseball cap', 'cowboy hat', 'top hat', 'helmet', 'necklace', 'flip flop', 'earmuffs', 'raincoat',
    'sleeping bag', 'magic wand',
    // garden and farm
    'watering can', 'wheelbarrow', 'rake', 'lawn mower', 'garden gnome', 'greenhouse', 'scarecrow', 'beehive',
    'anthill', 'bird cage', 'bird feeder', 'fishbowl', 'hammock', 'haystack', 'horseshoe', 'wishing well',
    // places and buildings
    'bridge', 'tunnel', 'windmill', 'skyscraper', 'barn', 'treehouse', 'log cabin', 'fountain',
    'traffic cone', 'ferris wheel', 'roller coaster', 'seesaw', 'trampoline', 'throne',
    // getting about
    'hot air balloon', 'submarine', 'periscope', 'canoe', 'raft', 'speedboat', 'houseboat', 'unicycle',
    'tricycle', 'parachute', 'jetpack', 'roller skate', 'pirate ship', 'flying saucer', 'steering wheel',
    'bulldozer', 'cable car', 'pogo stick',
    // people and make-believe
    'astronaut', 'mermaid', 'wizard', 'fairy', 'pirate', 'superhero',
    // play
    'treasure chest', 'puzzle piece', 'snow globe', 'rocking horse', 'disco ball', 'balloon animal',
    'boomerang', 'pinwheel', 'spinning top', 'snorkel',
    // outdoors
    'shooting star', 'icicle', 'iceberg', 'snowball', 'pine cone', 'pine tree', 'seaweed', 'lily pad',
    'dandelion', 'tulip', 'bamboo',
  ],
  hard: [
    'sleepwalking', 'campfire', 'treasure hunt',
    // doing things
    'juggling', 'fishing', 'skiing', 'surfing', 'swimming', 'dancing', 'painting', 'gardening', 'baking',
    'knitting', 'ice skating', 'snowboarding', 'rock climbing', 'bowling', 'camping', 'hiking', 'sailing',
    'skydiving', 'scuba diving', 'birdwatching', 'stargazing', 'sunbathing', 'reading', 'singing', 'ballet',
    'karaoke', 'yoga', 'tennis', 'golf', 'volleyball', 'badminton', 'chess', 'shopping', 'homework',
    'recycling', 'daydreaming', 'hibernation', 'melting', 'shadow', 'kite flying', 'feeding ducks',
    'raking leaves', 'blowing bubbles', 'puddle jumping', 'bike ride', 'air guitar', 'plate spinning',
    'tightrope', 'high five', 'piggyback', 'cartwheel', 'handstand', 'leapfrog', 'selfie', 'video call',
    'upside down', 'magic trick',
    // games, parties and treats
    'hide and seek', 'musical chairs', 'rock paper scissors', 'sack race', 'high jump', 'finish line',
    'obstacle course', 'birthday party', 'pool party', 'tea party', 'sleepover', 'pillow fort', 'picnic',
    'barbecue', 'fireworks', 'puppet show', 'family photo', 'bedtime story', 'bubble bath',
    'breakfast in bed', 'midnight snack', 'lemonade stand', 'science experiment',
    // people at work
    'chef', 'pilot', 'lifeguard', 'detective', 'beekeeper', 'dog walker',
    // places
    'beach', 'desert island', 'desert', 'jungle', 'waterfall', 'cave', 'farm', 'zoo', 'circus', 'safari',
    'aquarium', 'underwater', 'outer space', 'playground', 'library', 'supermarket', 'kitchen', 'bedroom',
    'classroom', 'airport', 'train station', 'car wash', 'flower shop',
    // scenes
    'traffic jam', 'road trip', 'rainy day', 'windy day', 'thunderstorm', 'sunset', 'moon landing',
    'rocket launch',
  ],
};

/**
 * Copycat: what the first drawing of each chain shows. Things with a clear
 * shape and a few details, so the copies drift in funny ways.
 */
export const COPYCAT_PROMPTS: readonly string[] = [
  // animals
  'a fish in a bowl', 'a penguin on an iceberg', 'a duck wearing boots', 'an owl reading a book',
  'a pig with wings', 'a giraffe in a car', 'a monkey eating a banana', 'a whale blowing bubbles',
  'a dog flying a plane', 'a dog chasing its tail', 'an elephant on a stool', 'a crab with a bucket',
  'a rabbit in a hat', 'a mouse eating cheese', 'a bird in a nest', 'a frog with a crown',
  'a lion wearing a tie', 'a cow on the moon', 'a bee on a flower', 'a sheep knitting socks',
  'a fox in a tent', 'a bear in a hammock', 'a mermaid on a rock', 'a unicorn on a skateboard',
  'an octopus playing drums', 'a camel with a suitcase', 'a dinosaur in a tutu', 'a hedgehog with an apple',
  'a snail racing a car', 'a fish riding a bike', 'a cat playing piano', 'a tortoise with a jetpack',
  'a squirrel with an acorn', 'a koala hugging a tree', 'a flamingo on one leg', 'a sloth on a branch',
  'a house on a turtle', 'a jellyfish with an umbrella', 'a seahorse riding a fish', 'a cat in a box',
  'a hamster on a wheel', 'a horse on a trampoline', 'a crocodile in a canoe', 'a cat up a tree',
  'a snake wearing a scarf', 'a worm in an apple', 'a scarecrow with a crow', 'a bus full of ducks',
  'a kangaroo with a backpack', 'a hippo in the bath', 'a rhino on roller skates', 'a caterpillar on a leaf',
  'a chick hatching', 'a goat on a roof', 'a panda eating bamboo', 'a peacock showing off',
  'a puppy in a shoe', 'a seal balancing a ball', 'a starfish on a surfboard', 'a basket of kittens',
  'a dragon in a teacup', 'a helicopter carrying a cow', 'a zebra in striped pyjamas',
  'a shark eating a doughnut', 'a butterfly with spotty wings', 'a chicken on a tractor',
  'a donkey with a cart', 'a lobster eating a lollipop', 'a teddy bear in bed', 'an ant carrying a leaf',
  'a dog in a raincoat', 'a ladder to the clouds',
  // make-believe
  'a dragon eating pizza', 'a robot watering a plant', 'a robot walking a dog', 'a robot made of boxes',
  'a melting snowman', 'a carrot riding a rabbit', 'a spaceship over a farm', 'an alien eating spaghetti',
  'a moon in a nightcap', 'a toaster with wings', 'a train made of sausages', 'a banana phone',
  'a hot dog doing yoga', 'an egg with a parachute', 'a king on a throne', 'a wizard with a wand',
  'a fairy on a mushroom', 'a gnome holding a fish', 'a pirate with a parrot',
  'an astronaut floating in space', 'a sun wearing sunglasses', 'a cloud raining frogs', 'a lollipop tree',
  // things
  'a rocket', 'a hot air balloon', 'a bike with a basket', 'a teapot pouring tea', 'a cactus with a balloon',
  'a cake with candles', 'a pirate ship', 'a train in a tunnel', 'a car with a surfboard',
  'a pizza with a face', 'a cupcake with a cherry', 'a doughnut with sprinkles', 'an ice cream volcano',
  'a bowl of noodles', 'a ship in a bottle', 'a tower of pancakes', 'a stack of books', 'a cookie jar',
  'an umbrella in the rain', 'a submarine with a periscope', 'a kite in a tree', 'an alarm clock ringing',
  'a pumpkin in a wheelbarrow', 'a slice of watermelon', 'a mug of hot chocolate', 'a vase of flowers',
  'an open treasure chest', 'a sunflower in a pot', 'a giant burger', 'a fried egg on toast',
  'a present with a bow', 'a crown with jewels', 'a bowl of fruit', 'a balloon dog', 'a sock puppet',
  'a steam train', 'a campfire with marshmallows',
  // places
  'a castle on a cloud', 'a lighthouse at night', 'a tree full of apples', 'a rainbow over a house',
  'a boat on a wave', 'a house with a slide', 'a sandcastle with flags', 'a windmill on a hill',
  'a mushroom house', 'a tree house', 'a piano on the beach', 'a bridge over a river',
  'a volcano wearing a hat', 'a tiny desert island', 'a sun hugging a cloud', 'a planet with rings',
  'a shooting star', 'a log cabin in snow', 'an igloo with a chimney', 'a gingerbread house',
];

/**
 * Doodle Telephone: each player writes the first prompt of their own chain.
 * When someone writes nothing before time runs out, one of these is used.
 * Short, funny scenes.
 */
export const TELEPHONE_PROMPTS: readonly string[] = [
  // animals up to something
  'a dog on a skateboard', 'a cat flying a kite', 'a penguin at a pool party', 'a horse playing the piano',
  'an octopus washing the dishes', 'a snail winning a race', 'a dinosaur at the library',
  'a seagull stealing a sandwich', 'a bear doing yoga', 'a cat taking a selfie',
  'a hamster driving a tiny car', 'a whale in a swimming pool', 'a chicken crossing the road',
  'a mouse lifting an elephant', 'a lion at the car wash', 'a duck going to work', 'a bee at a flower shop',
  'a dragon blowing out candles', 'a sloth in a hurry', 'a kangaroo playing basketball',
  'a squirrel with a treasure map', 'a penguin in the desert', 'a llama in pyjamas', 'a pig at the spa',
  'a dog reading the newspaper', 'an owl doing homework', 'a goat on a mountain bike', 'a cow in a spaceship',
  'a bird building a giant nest', 'a polar bear eating ice cream', 'a unicorn on a pogo stick',
  'a birthday party for a dog', 'a hippo doing ballet', 'a moose in a canoe', 'a camel building a sandcastle',
  'a sheep counting people', 'a fish going for a walk', 'a crab playing the violin',
  'a giant kitten visiting a city', 'a turtle late for school', 'an elephant hiding behind a tree',
  'a bird with a tiny umbrella', 'a frog in a raincoat', 'a dog digging for treasure', 'a cat eating sushi',
  'a mouse chasing a cat', 'a fox reading a bedtime story', 'a pig learning to fly',
  'a dog in a superhero cape', 'a duck jumping in puddles', 'a pigeon riding a bus',
  'an ant carrying a giant apple', 'a caterpillar putting on shoes', 'a flamingo on roller skates',
  'a dog walking a person', 'a goat eating the homework', 'a tortoise on a motorbike',
  'a dinosaur on a tricycle', 'a shark in a bathtub', 'a hot dog walking a dog', 'a bear on a bicycle',
  'a giraffe at the cinema', 'a zebra painting its stripes', 'a crocodile in a bubble bath',
  'a hedgehog hugging a balloon', 'a lobster in a bow tie', 'a jellyfish at a disco',
  'a parrot doing karaoke', 'a beaver building a bridge', 'frogs selling lemonade',
  'a snail delivering letters', 'a dragon toasting marshmallows', 'a monkey selling bananas',
  'a rabbit driving a carrot', 'an elephant on a tightrope', 'a snake playing the guitar',
  'a dolphin jumping through a hoop', 'a traffic jam of snails', 'a hammock between two giraffes',
  'a fridge full of penguins', 'a bus full of sheep', 'a hat full of rabbits', 'a tea party for teddy bears',
  'a picnic with too many ants', 'a koala with a jetpack', 'a panda doing a handstand', 'a worm in a top hat',
  'a rhino on a tiny bike', 'a gorilla playing the drums', 'a suitcase full of cats',
  'a rocket full of chickens',
  // people and make-believe
  'a robot baking a cake', 'a robot learning to dance', 'a snowman at the beach',
  'a snowman building a person', 'a grandma on a roller coaster', 'a grandad on a trampoline',
  'an alien delivering pizza', 'an alien visiting the zoo', 'a pirate on a unicycle',
  'a pirate with a rubber duck', 'a wizard stuck in traffic', 'a superhero stuck in a tree',
  'a mermaid at the supermarket', 'an astronaut golfing on the moon', 'a pancake flipping a chef',
  'a king on a tiny throne', 'a fairy riding a bumblebee', 'a gnome fishing in a puddle',
  'a cowboy riding a cow', 'a farmer chasing a runaway pig', 'a scarecrow scared of birds',
  'a window cleaner on a skyscraper', 'the moon in a sleeping bag', 'a rain cloud following a person',
  // silly things
  'a cactus at a balloon party', 'a cactus in a snowstorm', 'a potato on the sofa', 'a strawberry sunbathing',
  'a forest of broccoli', 'a banana on a waterslide', 'a sandwich on a surfboard',
  'a cloud raining spaghetti', 'a volcano erupting popcorn', 'a lighthouse with a disco ball',
  'a bath full of frogs', 'a car full of balloons', 'a house made of cake', 'a boat made of cheese',
  'a tree growing doughnuts', 'a cake taller than a house', 'a toaster launching toast',
  'an alarm clock running away', 'a sock escaping the washing machine', 'an umbrella turning inside out',
  'a tent blowing away', 'a snowball rolling downhill', 'a tractor pulling a giant carrot',
  'a submarine in a fishbowl', 'a picnic on the moon', 'an ice cream in a sauna', 'a bed flying over a city',
  'a castle made of pillows', 'a cardboard box rocket', 'a kitchen covered in flour',
  'a pizza with everything on it', 'a hot air balloon race', 'a waterfall of chocolate',
  'a mountain of socks', 'a rainbow made of fruit', 'a sandcastle with a doorbell',
  'a snowman with a hairdryer', 'a broom and a mop dancing',
];
