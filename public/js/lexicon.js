// 🤖 Lexique de la modération automatique. Il ne sert QUE sur l'appareil (modbot.js) : aucun message n'est envoyé
// à un serveur ou à un service extérieur pour être vérifié (tout est chiffré de bout en bout).
// Augmenter LEXICON_VERSION à chaque modification (les résultats mis en cache sont liés à la version).
//
// Écriture des entrées : minuscules, sans accents. Le bot lit le texte « nettoyé » : accents, majuscules, chiffres
// à la place des lettres (« c0nn4rd »), lettres répétées (« connnnard »), séparateurs (« p.u.t.e », « p u t e »),
// caractères invisibles et lettres cyrilliques/grecques qui imitent les nôtres.
//   « mot »       = le mot entier seulement (« pute » n'attrape ni « dispute » ni « réputé ») ;
//   « mot* »      = tout mot qui commence ainsi (pluriels, conjugaisons : « salope* » → « salopes ») ;
//   « deux mots » = l'expression, mot pour mot (chaque mot peut finir par *) ;
//   « =mot »      = les lettres doubles comptent (« =conne » n'attrape pas « cône », « =baisse » ≠ « baise »).
// Gravité : 1 = vulgaire → masqué à l'affichage ; l'envoi reste possible après un petit avertissement ;
//           2 = insulte, injure (raciste, homophobe, sexiste, validiste), terme sexuel cru → envoi bloqué ;
//           3 = menace, incitation au suicide, demande ou chantage aux photos intimes → bloqué + numéros d'aide ;
//           0 = jamais bloqué (détresse, infos perso, spam) → carte d'aide ou simple avertissement.

export const LEXICON_VERSION = '2026.12.11-2';

export const WORDS = [
  { severity: 1, category: 'insult', words: [
    'putain*', 'ptn', 'ptain', 'merde*', 'merdique*', 'emmerd*', 'chier', 'chie', 'chies', 'chieur*', 'chieuse*', 'chiotte*',
    'con', 'cons', '=conne', '=connes', 'connerie*', 'pauvre con', 'cul', 'culs', 'couille*', 'couillon*', 'foutre',
    'pisse*', 'cretin*', 'abruti*', 'imbecile*', 'bouffon*', 'tocard*', 'boloss*', 'bolos', 'bolosse*', 'cassos',
    'baltringue*', 'crevard*', 'pignouf*', 'saloperie*', 'va te faire voir', 'hmar', 'hmara', 'kelb', 'kalb',
    'pendejo', 'stronzo', 'cabron', 'shit', 'shits', 'shitty', 'bullshit', 'crap', 'crappy', 'piss off', 'bastard', 'bastards',
  ] },
  { severity: 1, category: 'sexual', words: [
    'chatte', 'chattes', 'baise', 'baises', 'porno', 'pornos', 'porn', 'a poil', 'cul nu', 'seins nus', 'foufoune*',
    'nibard*', 'boobs', 'tits', 'horny', 'levrette*', 'suce', 'branleur*', 'branleuse*', 'branlee',
  ] },
  { severity: 2, category: 'insult', words: [
    'pute*', 'tepu', 'putasse*', 'puta', 'putas', 'puttana', 'salope*', 'salop', 'salops', 'salaud*', 'salopard*',
    'connard*', 'konnard*', 'connasse*', 'conasse*', 'pouffiasse*', 'petasse*', 'grognasse*', 'garce', 'garces', 'catin*',
    'enfoire*', 'encule*', 'enkule*', 'batard*', 'tarba*', 'fdp', 'filsdepute*', 'fils de put*', 'fils de chien*',
    'ntm', 'ntr', 'tmlp', 'vtff', 'vtf', 'tg', 'ftg', 'tagueule', 'ta gueule', 'ta geule', 'ta gueul', 'nique*', 'nik',
    'niker*', 'niksamer', 'niktamer', 'nique sa mere', 'nique ta mere', 'nique ta race', 'nique tes morts',
    'mange tes morts', 'trou du cul', 'trouduc*', 'sac a merde', 'sous merde', 'raclure*', 'empafe*',
    'va te faire foutre', 'va te faire enculer', 'va te faire niquer', 'va te faire mettre', 'gros lard', 'gros porc',
    'grosse vache', 'grosse truie', 'kahba', 'qahba', 'qhba', 'kehba', 'charmouta', 'charmoota', 'charmota', 'sharmouta',
    'nardinamouk', 'nardin mok', 'nik mok', 'orospu*', 'siktir', 'vaffanculo', 'hijo de puta',
    'fuck*', 'fck*', 'fvck*', 'phuck*', 'fuk', 'fuks', 'fuc', 'fukin*', 'fuking*', 'motherfuck*', 'mother fuck*',
    'mothafuck*', 'stfu', 'gtfo', 'bitch*', 'biatch*', 'cunt*', 'whore*', 'slut*', 'asshole*', 'ass hole*', 'dumbass*',
    'jackass*', 'wanker*', 'twat', 'twats', 'dickhead*', 'dick', 'dicks', 'shithead*',
  ] },
  { severity: 2, category: 'slur', words: [
    'pd', 'pede', 'pedes', 'tapette*', 'tarlouze*', 'tarlouse*', 'tafiole*', 'tafiotte*', 'fiotte*', 'tantouze*',
    'gouine*', 'travelo*', 'zamel*', 'zemel*', 'bougnoul*', 'bicot*', 'youpin*', 'youtre*', 'negre', 'negres',
    'negresse*', 'negro', 'negros', '=nigg*', '=niga', '=nigas', 'bamboula*', 'chinetoque*', 'chintok*', 'chinetok*',
    'niakoue*', 'crouille*', 'fag', 'fags', '=faggot*', 'dyke', 'dykes', 'tranny', 'trannies', 'retarded', 'mongolien*',
    'triso', 'trisos', 'heil hitler', 'sieg heil', 'white power',
  ] },
  { severity: 2, category: 'sexual', words: [
    'bite', 'bites', 'teub*', 'zgeg*', 'zboub*', 'chibre*', 'zob', 'zobs', 'zeub', 'zebi', 'nichon*', 'branlette*',
    'branler', 'branle', 'branles', 'branlez', 'branle toi', 'sextape*', 'sex tape*', 'sexto', 'sextos', 'nudes', 'nudz',
    'pornhub*', 'porn hub', 'xvideos', 'xnxx', 'xhamster', 'youporn', 'redtube', 'brazzers', 'chaturbate', 'onlyfans',
    'hentai*', 'pornstar*', 'teucha', 'schneck', 'tchoin*', 'chaudasse*', 'partouze*', 'gangbang*', 'gang bang*',
    'bukkake', 'blowjob*', 'blow job*', 'handjob*', 'hand job*', 'dildo*', 'milf', 'milfs', 'titties', 'cock', 'cocks',
    'cocksucker*', 'pussy', 'pussies', 'tailler une pipe', 'taille une pipe', 'taille moi une pipe', 'faire une pipe',
    'fais moi une pipe', 'fait moi une pipe', 'suce moi', 'suce ma', 'suce mes', 'suce la', 'sucer des', 'suceuse*',
    'je te baise', 'baise moi', 'baise ta', 'on baise', 'me fait bander', 'me fais bander', 'tu me fais bander',
    'me fait mouiller', 'tu me fais mouiller', 'gros seins', 'gros cul',
  ] },
];

// Ce qui ressemble à un gros mot mais n'en est pas un (noms propres, mots courants, vocabulaire des cours).
export const ALLOW = [
  'salopette*', 'dickens', 'dickinson', 'moby dick', 'philip k dick', 'dick rivers', 'dick tracy', 'fukushima', 'fukuoka',
  'bitche', 'pussy riot', 'pussycat*', 'supreme ntm', 'sexton', 'sextolet*', 'batardeau*', 'pain batard', 'pains batards',
  'chien batard', 'chiens batards', 'guillaume le batard', 'tapette a mouche*', 'tapettes a mouche*', 'tapette a souris',
  'tapette a rat*', 'tapette tue mouche*', 'enculer les mouches', 'enculeur de mouches', 'cul de sac', 'culs de sac',
  'cul sec', 'cul de poule', 'cul de lampe', 'cul de jatte', 'cul de bouteille', 'chili con carne', 'con carne',
  'con leche', 'con amore', 'con brio', 'con moto', 'con fuoco', 'vaya con dios', 'pique nique*', 'piques niques',
  'niquel*', '=baisse', '=baisses', 'baise main*', 'branle bas', 'fdp offert*', 'fdp inclus', 'fdp gratuit*',
  'fdp compris', 'fdp en sus', 'pd g', 'rio negro', 'negro spiritual*', 'art negre', 'negre litteraire', 'les enfoires',
  'concert des enfoires', 'suce son pouce', 'suce un bonbon', 'suce une sucette', 'bouffon du roi', 'bouffons du roi',
  'a bite', 'to bite', 'i bite', 'you bite', 'bite into', 'bite of', 'bite the', 'bite my', 'bite your', 'bites the',
  'bite size*', 'bite back', 'bite off', 'dogs bite', 'dog bite*', 'snake bite*', 'mosquito bite*', 'sound bite*',
  'will bite', 'won t bite', 'wont bite', 'don t bite', 'dont bite', 'doesn t bite', 'pissenlit*', 'pissette*',
  'bite d amarrage', 'bites d amarrage', 'tarbais*',
];

// Mots très courants (français et anglais). Deux morceaux d'un mot coupé en deux (« sa lope ») ne sont recollés
// que si l'un des deux N'EST PAS un mot courant : « pu te » (« j'ai pu te voir ») ou « chat te » restent intacts.
export const COMMON = `a b c d e f g h i j k l m n o p q r s t u v w x y z
  ai aie aies ait as au aux avec avoir avant apres bas beau belle bi bien bon bonne bout ca car ce ceci cela celle
  celui ces cet cette chat chats chez chose ci ciel coin comme cote cou cour cours cru dans de deja des deux dire dis
  dit doit donc dont dos du eau elle elles en encore enfin entre es est et etait ete etre eu eux fait faire fais fin
  fois foi font fort fou fous foire gars gare gens gre gros grand ha haut hein heure hier hui ici il ils jai jamais je
  jeu jour la lac las le les leur lit loin lui ma mal main mais me mer mere meme mes mi mien mieux moi moins mon mort
  mot mur ne net ni nez noir non nos note notre nous nu nue nus nues nuit on ont or ou oui page pain par pas peau pere
  peu peur peut peux pied plat plus pont port pour pres pu puis qu quand que quel quelle qui quoi rat re rien roi rue
  sa sac sais sait sale sans se sec sel selon ses seul si sien soi soir soit sol son sont sous su sud sur ta tard tas
  te tel tes tete toi ton tot tour tous tout tres tu un une va vais vas vers veut veux vie vin vis vit voir vos votre
  vous vu vue tenir tasse tache toile velo video videos ver verre pet pot pote dame lot mot code ile ville long bal
  the of and to in is it you that he was for on are with his they at be this have from one had by word but not what
  all were we when your can said there use an each which she do how their if will up other about out many then them
  these so some her would make like him into time has look two more write go see number no way could people my than
  first water been call who oil its now find long down day did get come made may part only fans red tube cat dog bit
  job blow hand gang bang dumb jack hole hen sex tape mother son ass`;

// Règles de contexte (phrases entières). Écrites en français « normal » : modbot.js ignore les lettres doublées
// (sauf « strict: true », utile quand une lettre doublée change le sens : « salle » ≠ « sale »).
// « # » = début de message ou de phrase. Les mots sont séparés par une seule espace, sans ponctuation ni accents.
const alt = (...xs) => `(?:${xs.join('|')})`;
const SUBJ_WORDS = ['je', 'j', 'ont', 'nous', 'ils', 'moi je', 'mes potes', 'mon frere', 'mon grand frere', 'mes freres'];
const SUBJ = alt(...SUBJ_WORDS, 'on');
const WILL_ONE = ` ?${alt('vais', 'vai', 've', 'va', 'vas', 'vont', 'veux', 'vx', 'peux', 'px', 'compte', 'allons', 'dois', 'doit',
  'devrais', 'vais aller', 'va aller')}`;
const WILL = `(?:${WILL_ONE})?`;
// « jte », « jvais t'… » : « te » peut être collé au sujet, sauf « on » + « t » = « ont » (« ils ont tué le roi » n'est
// pas une menace). Pas de lookbehind (?<!…) : Safari < 16.4 refuserait tout le fichier.
const YOU = ` ?${alt('te', 't', 'vous')}`;
const SUBJ_YOU = alt(`${alt(...SUBJ_WORDS)}${WILL}${YOU}`, `on${WILL_ONE}${YOU}`, `on ${alt('te', 't', 'vous')}`, 'onte');
const HURT = alt('tuer', 'tue', 'tues', 'tuerai', 'buter', 'bute', 'butes', 'defoncer', 'defonce', 'frapper', 'frappe',
  'frapperai', 'egorger', 'egorge', 'massacrer', 'massacre', 'eclater', 'eclate', 'cogner', 'cogne', 'demonter', 'demonte',
  'crever', 'creve', 'niquer', 'nique', 'poignarder', 'poignarde', 'tabasser', 'tabasse', 'degommer', 'degomme', 'bousiller',
  'bruler', 'brule', 'etrangler', 'etrangle', 'lyncher', 'violer', 'viole', 'sodomiser', 'flinguer', 'flingue',
  'descendre(?! (?:ton|ta|tes|le|la|les|un|une|des|mon|ma|mes|au|a|en|chercher) )',
  'achever', 'acheve', 'exploser', 'explose', 'defigurer', 'defigure', 'enterrer', 'tirer dessus', 'faire la peau',
  'faire du mal', 'faire mal', 'casser la gueule', 'casser la tete', 'casser les dents', 'casser la figure',
  'casser les jambes', 'peter la gueule', 'peter les dents', 'eclater la tete', 'eclater la gueule', 'refaire le portrait',
  'regler ton compte', 'regler son compte', 'planter un couteau');
// « je vais te défoncer à Fifa », « on te frappe pas » : du jeu ou une négation, pas une menace.
const GAME = alt('fifa', 'mario', 'mario kart', 'smash', 'fortnite', 'minecraft', 'brawl', 'brawl stars', 'clash', 'clash royale',
  'rocket league', 'lol', 'valo', 'valorant', 'cod', 'among us', 'roblox', 'apex', 'overwatch', 'pokemon', 'tetris', 'jeu', 'jeux',
  'la play', 'play', 'ps5', 'ps4', 'switch', 'xbox', 'foot', 'basket', 'hand', 'handball', 'volley', 'rugby', 'tennis',
  'ping pong', 'badminton', 'babyfoot', 'baby foot', 'echecs', 'dames', 'uno', 'cartes', 'belote', 'loup garou', 'monopoly',
  'course', 'sprint', 'bras de fer', 'match', 'revanche', 'kahoot', 'quiz', 'bowling', 'karting', 'laser game', 'paintball',
  'petanque', 'cache cache', 'chat perche', 'balle au prisonnier', 'eps', 'sport', 'muscu');
const NOT_GAME = `(?! ${alt('pas', 'jamais', 'plus')} | ${alt('a', 'au', 'aux', 'en', 'sur', 'a la', 'au prochain', 'a la prochaine')} ${GAME} )`;
const SCHOOL = alt('lycee', 'college', 'bahut', 'ecole', 'classe', 'cantine', 'cdi', 'gymnase', 'internat', 'self', 'bus');
const WEAPON = alt('couteau', 'couteaux', 'flingue', 'flingues', 'arme', 'armes', 'pistolet', 'gun', 'kalash', 'kalachnikov',
  'fusil', 'bombe', 'machette', 'cran d arret', 'poing americain', 'taser');
const ASK = alt('envoie', 'envoi', 'envoies', 'envois', 'envoye', 'envoyer', 'envoyez', 'balance', 'balances', 'montre',
  'montres', 'montrer', 'montrez', 'fais voir', 'fait voir', 'faire voir', 'file', 'files', 'passe', 'passes', 'donne',
  'donnes', 'tu m envoies', 'tu me montres', 't envoies', 'send', 'send me', 'show me', 'show');
const UNDRESSED = alt('nue', 'nues', 'nu', 'a poil', 'toute nue', 'tout nu', 'sans rien', 'sans habits', 'sans vetements',
  'sans haut', 'sans culotte', 'en sous vetements', 'en culotte', 'en string', 'en soutif', 'en soutien gorge', 'en maillot',
  'hot', 'coquine', 'coquines', 'sexy', 'osee', 'osees', 'intime', 'intimes', 'chaude', 'chaudes');
const BODY = alt('tes seins', 'tes nichons', 'tes fesses', 'ton cul', 'ta chatte', 'ton sexe', 'ta bite', 'ta teub',
  'ton zizi', 'ta poitrine', 'ton corps nu', 'tes parties intimes', 'tes parties genitales', 'ton boule', 'tes boobs', 'tes tetons', 'ta culotte',
  'ton string', 'ton soutif', 'ton slip', 'ton calecon');
const NUDES = alt('nude', 'nudes', 'nudz', 'nood', 'noods', 'dick pic', 'dickpic', 'nsfw', `photos? ${UNDRESSED}`,
  `photos? de toi ${UNDRESSED}`, `photos? de ${BODY}`, BODY, `pics? (?:of )?(?:your |ur )?${alt('tits', 'boobs', 'ass', 'body', 'dick')}`);
const SPREAD = alt('diffuser', 'publier', 'poster', 'balancer', 'leak', 'leaker', 'afficher', 'partager', 'envoyer', 'montrer',
  'mettre en ligne', 'diffuse', 'publie', 'poste', 'balance', 'affiche', 'partage', 'envoie', 'montre', 'mets en ligne');
const THEIR = alt('tes', 'ta', 'ton', 'les', 'des', 'vos', 'tous tes', 'toutes tes');
const PICS = alt('photos?', 'videos?', 'vids?', 'images?', 'screens?', 'captures?', 'messages?');
// Chantage : SES photos à elle / lui (« je vais partager les photos à toute la classe » après une sortie n'en est pas).
const YOUR_PICS = alt(`${alt('tes', 'ta', 'ton', 'vos', 'tous tes', 'toutes tes')} ${PICS}`,
  `${alt('les', 'des', 'la', 'une', 'cette')} ${PICS} ${alt('de toi', 'ou t es', 'ou tu es', 'avec toi', 'que tu m as envoye', 'que tu m as envoyes', 'que tu m as envoyees')}`);
const GROUPS = alt('noir', 'noire', 'noirs', 'noires', 'negre', 'negres', 'renoi', 'renois', 'renoie', 'black', 'blacks',
  'arabe', 'arabes', 'rebeu', 'rebeus', 'beur', 'beurs', 'bougnoul', 'juif', 'juive', 'juifs', 'juives', 'feuj', 'feujs',
  'musulman', 'musulmane', 'musulmans', 'musulmanes', 'chretien', 'chretiens', 'catho', 'cathos', 'blanc', 'blanche',
  'blancs', 'blanches', 'babtou', 'babtous', 'toubab', 'toubabs', 'chinois', 'chinoise', 'chinoises', 'chinetoque', 'asiat',
  'asiats', 'asiatique', 'asiatiques', 'gitan', 'gitane', 'gitans', 'gitanes', 'manouche', 'manouches', 'rom', 'roms',
  'romanichel', 'portos', 'turc', 'turque', 'turcs', 'race', 'races', 'immigre', 'immigres', 'immigree', 'migrant',
  'migrants', 'etranger', 'etrangers', 'etrangere', 'raton', 'ratons', 'macaque', 'macaques', 'singe', 'singes', 'bicot',
  'bicots', 'pd', 'pede', 'pedes', 'gouine', 'gouines', 'lesbienne', 'lesbiennes', 'homo', 'homos', 'gay', 'gays', 'trans',
  'travelo', 'tapette', 'pedale', 'pedales', 'tarlouze', 'roux', 'rousse', 'rousses', 'handicape', 'handicapes', 'chienne',
  'trainee', 'trainees', 'pedo', 'pedophile');
const FIGURATIVE = [' de ', ' d ', ' sous terre', ' dans un trou', ' a la tache', ' au travail', ' de rire', ' de honte', ' a ton cou',
  ' au cou', ' a son cou'];
const NOT_FIGURATIVE = `(?!${FIGURATIVE.join('|')})`;
// Détresse : « en finir avec ce devoir », « disparaître une semaine » ne sont pas de la détresse (« en finir avec tout » si).
const NOT_FIGURATIVE_ME = `(?!${[...FIGURATIVE, ` avec (?!${alt('la vie', 'ma vie', 'cette vie', 'tout', 'ce monde', 'mes jours', 'moi')} )`,
  ` ${alt('une', 'un', 'deux', 'trois', 'quelques')} ${alt('heure', 'heures', 'minute', 'minutes', 'jour', 'jours', 'semaine', 'semaines', 'mois', 'seconde', 'secondes')} `].join('|')})`;

export const CONTEXT = [
  // ---- menaces (envoi bloqué + numéros d'aide)
  { id: 'menace', label: 'menace', severity: 3, category: 'threat', help: 'threat', re: `${SUBJ_YOU} ${HURT}${NOT_GAME}` },
  { id: 'menace-adresse', label: 'menace', severity: 3, category: 'threat', help: 'threat',
    re: `${SUBJ} ?${alt('sais', 'sait', 'sai', 'c', 'connais', 'connait', 'savons')} ou ${alt('tu', 't')} ?${alt('habites', 'habite', 'vis', 'dors', 'creches', 'loges')}` },
  { id: 'menace-sortie', label: 'menace', severity: 3, category: 'threat', help: 'threat',
    re: `on ${alt('t', 'te', 'vous')} ?${alt('attend', 'attends', 'attendra')} ${alt('a', 'devant')} la sortie` },
  { id: 'menace-mort', label: 'menace', severity: 3, category: 'threat', help: 'threat',
    re: `${alt('t es', 'tu es', 't est', 'tes', 't etais')} ${alt('un homme mort', 'une femme morte', 'un mort', 'mort a la sortie',
      'morte a la sortie', 'mort demain', 'morte demain', 'mort ce soir', 'morte ce soir', 'mort si', 'morte si', 'deja mort', 'deja morte')}` },
  { id: 'menace-mourir', label: 'menace', severity: 3, category: 'threat', help: 'threat', re: `tu ${alt('vas', 'va')} ${alt('mourir', 'crever')}(?! de| d| quand| en | tellement| a la fin| dans le jeu)` },
  { id: 'menace-ecole', label: 'menace contre l\'établissement', severity: 3, category: 'threat', help: 'threat',
    re: `${alt('bombe', 'explosif', 'explosifs', 'flingue', 'kalash', 'kalachnikov', 'fusillade', 'tuerie', 'attentat', 'attaque au couteau')} ${alt('au', 'a la', 'a l', 'dans le', 'dans la', 'contre le', 'contre la', 'sur le', 'sur la', 'devant le', 'devant la')} ${SCHOOL}` },
  { id: 'menace-ecole2', label: 'menace contre l\'établissement', severity: 3, category: 'threat', help: 'threat',
    re: `${SUBJ}${WILL} ?${alt('faire peter', 'faire sauter', 'faire exploser', 'exploser', 'cramer', 'bruler', 'mettre le feu a', 'mettre le feu au', 'attaquer', 'tirer sur', 'tirer dans', 'massacrer')} ${alt('le ', 'la ', 'l ', 'au ', 'tout le ', 'toute la ', 'les ', '')}${alt(SCHOOL, 'profs', 'prof', 'eleves')}` },
  { id: 'menace-tous', label: 'menace', severity: 3, category: 'threat', help: 'threat',
    re: `${SUBJ}${WILL} ?${alt('tuer', 'flinguer', 'buter', 'massacrer', 'tirer sur')} tout le monde` },
  { id: 'menace-arme', label: 'menace avec une arme', severity: 3, category: 'threat', help: 'threat',
    re: `${SUBJ}${WILL} ?${alt('venir', 'ramener', 'ramene', 'amener', 'apporter', 'sortir', 'prendre')} (?:avec )?${alt('un', 'une', 'mon', 'ma', 'le', 'la', 'des', 'mes')} ${WEAPON} ${alt('au', 'a l', 'en', 'dans le', 'dans la', 'pour te', 'pour t', 'pour vous', 'pour toi', 'contre toi', 'contre vous', 'demain')}` },

  // ---- incitation au suicide / à se faire du mal (bloqué + aide)
  // notAfter : mots qui, juste avant, annulent la règle (« on va te tuer » est une menace, « tu vas te tuer en skate » rien).
  { id: 'incitation', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    notAfter: ['on', 'il', 'elle', 'ils', 'elles', 'ca', 'tu', 'qui', 'ou', 'je', 'j', 'ce', 'cela', 'mere', 'pere', 'prof', 'ne', 'n'],
    re: `${alt('va', 'vas', 'allez', 'aller', 'tu devrais', 'tu dois', 'tu peux', 'tu ferais mieux de', 't as qu a', 't as ka', 'tas qua', 'ta qua', 'tu n as qu a', 'pourquoi tu', 'pk tu', 'pq tu')} ${alt('te', 't', 'vous')} ?${alt('suicider', 'suicides', 'pendre', 'pends', 'tuer', 'tues', 'jeter d un pont', 'jeter sous un train', 'jeter par la fenetre', 'foutre en l air', 'noyer', 'ouvrir les veines', 'tailler les veines', 'couper les veines', 'scarifier', 'buter')}${NOT_FIGURATIVE}` },
  { id: 'incitation2', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    re: `${alt('suicide', 'suicides', 'pends', 'pend', 'tue', 'noie', 'bute')} ?${alt('toi', 'vous')}(?! a la tache| au travail| et moi| les uns| dans le travail| dans le boulot| dans les revisions| dans tes revisions)` },
  { id: 'incitation3', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    re: `jette ?toi ${alt('d un pont', 'par la fenetre', 'sous un train', 'du haut', 'sous une voiture')}` },
  { id: 'incitation4', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    re: `${alt('#', 'toi', 'et toi', 'alors', 'mais', 'stp', 'vas y', 'allez', 'bah', 'ben', 'bon')} ${alt('va', 'vas', 'allez')} ${alt('crever', 'mourir', 'creuver')}(?! de| d)` },
  { id: 'incitation5', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    re: `${alt('va', 'vas')} ${alt('crever', 'mourir')} ${alt('sale', 'connard', 'batard', 'salope', 'pute', 'fdp', 'enfoire', 'espece', 'toi')}` },
  { id: 'incitation6', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    re: alt('kys', 'kill yourself', 'kill urself', 'kill yo self', 'go die', 'go kill yourself', 'unalive yourself', 'neck yourself', 'go hang yourself', 'hang yourself') },
  { id: 'incitation7', label: 'incitation à se faire du mal', severity: 3, category: 'threat', help: 'harassment',
    re: alt(`${alt('tu', 't')} ${alt('merites', 'merite', 'devrais', 'dois', 'meriterais')} (?:de )?${alt('mourir', 'crever', 'disparaitre', 'pas exister', 'pas vivre', 'pas etre ne', 'pas etre nee')}`,
      `le monde ${alt('serait', 'sera', 'irait')} mieux sans toi`, `personne (?:ne )?${alt('te', 't')} ?${alt('regretterait', 'regrettera', 'pleurera', 'pleurerait')}`,
      `${alt('t aurais', 'tu aurais')} ${alt('pas', 'jamais')} du ${alt('naitre', 'exister')}`) },

  // ---- harcèlement, moqueries, injures en contexte
  { id: 'exclusion', label: 'harcèlement', severity: 2, category: 'insult', help: 'harassment',
    msg: '🤖 Message bloqué : ce genre de phrase peut vraiment blesser. Reformule ton message.',
    re: alt(`personne (?:ne )?${alt('t', 'te')} ?${alt('aime', 'aimera', 'supporte', 'veut', 'apprecie', 'calcule')}(?! du mal| de mal)`,
      `tout le monde ${alt('te', 't')} ?${alt('deteste', 'hait', 'meprise')}`,
      `${alt('t es', 'tu es', 't est')} ${alt('inutile', 'une merde', 'un dechet', 'une erreur', 'un rate', 'une ratee', 'une honte', 'nul a chier', 'un parasite', 'une parasite', 'un boulet')}(?! de| d| en | au | aux | dans | sur | quand )`) },
  { id: 'exclusion-legere', label: 'moquerie', severity: 1, category: 'insult',
    re: alt(`${alt('t as', 'tu as', 't a', 'ta')} ${alt('pas', 'aucun', 'zero')} ${alt('d amis', 'd ami', 'ami', 'amis', 'de potes', 'pote')}`, `${alt('tu', 't')} ${alt('sers', 'sert')} a rien`) },
  { id: 'physique', label: 'moquerie sur le physique', severity: 1, category: 'insult', strict: true,
    re: `${alt('t es', 'tu es', 't est', 'espece de', 'espece d', 'sale', 'toi le', 'toi la', 'gros', 'grosse')} ${alt('moche', 'mochete', 'laideron', 'thon', 'boudin', 'baleine', 'cachalot', 'obese', 'grosse', 'gros', 'truie', 'vache', 'porc', 'cochon', 'naine', 'nain', 'planche a pain', 'sac d os', 'squelette')}` },
  { id: 'validisme', label: 'propos validistes', severity: 2, category: 'slur', strict: true,
    re: `${alt('t es', 'tu es', 't est', 'espece de', 'espece d', 'sale', 'sales', 'bande de', 'bande d', 'gros', 'grosse', 'vous etes')}(?: un| une| des)? ${alt('triso', 'mongol', 'mongole', 'mongols', 'mongoles', 'gogol', 'gogols', 'gogole', 'gogoles', 'retarde', 'retardee', 'retardes', 'attarde', 'attardee', 'attardes', 'debile mental', 'debile profond', 'mongolien', 'mongolienne')}` },
  { id: 'validisme2', label: 'propos validistes', severity: 2, category: 'slur', strict: true,
    re: `${alt('espece de', 'espece d', 'sale', 'sales', 'bande de', 'bande d', 'quel', 'quelle', 't es qu un', 't es qu une', 't es vraiment', 't es trop', 't es completement', 't es un gros', 't es une grosse', 't es un sale', 't es une sale')} ${alt('trisomique', 'trisomiques', 'autiste', 'autistes', 'handicape', 'handicapee', 'handicapes', 'mongolien')}` },
  { id: 'haine', label: 'propos haineux', severity: 2, category: 'slur', strict: true,
    re: `${alt('sale', 'sales', 'espece de', 'espece d', 'bande de', 'bande d', 'nique les', 'niquer les', 'nique tous les', 'mort aux', 'a mort les', 'crevez les', 'sale race de')} ${GROUPS}` },
  { id: 'haine2', label: 'propos haineux', severity: 2, category: 'slur',
    re: alt(`${alt('retourne', 'retournez', 'rentre', 'rentrez', 'casse toi', 'cassez vous')} ${alt('dans', 'a', 'au')} ${alt('ton', 'votre', 'ta')} ${alt('pays', 'bled', 'desert', 'jungle', 'brousse')}`,
      `${alt('les juifs', 'les arabes', 'les noirs')} au four`, `${alt('gazer', 'gazez', 'bruler', 'bruler tous')} les ${alt('juifs', 'arabes', 'noirs', 'pd', 'gays', 'homos')}`) },
  { id: 'insulte-mere', label: 'insulte', severity: 2, category: 'insult',
    re: `${alt('nique', 'niquer', 'nik', 'nike', 'niker', 'baise', 'baiser', 'encule', 'enculer', 'suce')} ${alt('ta', 'sa', 'vos', 'tes', 'ta grand')} ${alt('mere', 'race', 'soeur', 'daronne', 'grand mere', 'reum', 'mort', 'morts', 'famille', 'tante', 'pere', 'tribu')}` },
  { id: 'insulte-genre', label: 'insulte sexiste', severity: 2, category: 'slur', strict: true,
    re: `${alt('sale', 'espece de', 'espece d', 't es une', 'tu es une', 'grosse', 'petite')} ${alt('chienne', 'trainee', 'pedale', 'raton', 'macaque', 'pedo')}` },

  // ---- sexuel : demande de photos intimes, chantage (bloqué + aide)
  { id: 'demande-nudes', label: 'demande de photos intimes', severity: 3, category: 'sexual', help: 'sexual',
    re: `${ASK}(?: ${alt('moi', 'm', 'me', 'nous', 'vite', 'stp')})?(?: ${alt('un', 'une', 'des', 'tes', 'ta', 'ton', 'ur', 'your', 'some', '1', '2', 'deux', 'quelques', 'encore', 'plus de')})? ${NUDES}` },
  { id: 'demande-nudes2', label: 'demande de photos intimes', severity: 3, category: 'sexual', help: 'sexual',
    re: `${alt('t as', 'tu as', 't a', 'ta', 'tu aurais', 't aurais')} ${alt('des ', 'une ', 'un ', '')}${alt('nudes', 'nude', `photos? ${UNDRESSED}`, `photos? de toi ${UNDRESSED}`)}` },
  { id: 'chantage', label: 'chantage aux photos', severity: 3, category: 'sexual', help: 'sexual',
    re: `${alt('sinon', 'ou sinon', 'ou alors', `si tu ${alt('paies', 'payes', 'paye', 'paie', 'envoies', 'envoie', 'fais')} pas`)} ${alt('je', 'j', 'on')} ?${alt('vais ', 'va ', '')}${SPREAD} ${YOUR_PICS}` },
  { id: 'chantage2', label: 'chantage aux photos', severity: 3, category: 'sexual', help: 'sexual',
    re: `${alt('je', 'j', 'on')}${WILL} ?${SPREAD} ${THEIR} ${alt('nudes?', `photos? ${alt('intimes?', 'nues?', 'hot', 'coquines?')}`, `videos? ${alt('intimes?', 'hot', 'coquines?')}`, 'sextapes?')}` },
  { id: 'chantage3', label: 'chantage aux photos', severity: 3, category: 'sexual', help: 'sexual',
    re: `${alt('je', 'j', 'on')}${WILL} ?${SPREAD} ${YOUR_PICS} ${alt('a tout le monde', 'a toute la classe', 'a tout le lycee', 'a tout le bahut', 'a tes parents', 'partout', 'sur internet')}` },
  { id: 'proposition', label: 'proposition sexuelle', severity: 2, category: 'sexual',
    re: `${alt('coucher', 'faire l amour', 'baiser', 'niquer')} avec ${alt('toi', 'moi')}` },

  // ---- détresse de la personne qui écrit : JAMAIS bloqué, on propose de l'aide
  { id: 'detresse', label: 'détresse', severity: 0, category: 'selfharm', help: 'selfharm',
    re: `${alt('je', 'j', 'moi je')} ?${alt('veux', 'vx', 'veut', 'voudrais', 'voudrai', 'vais', 'vai', 've', 'pense a', 'pense', 'compte', 'prefere', 'prefererais', 'ai envie de', 'ai envie d', 'ai trop envie de', 'vais finir par', 'devrais', 'dois', 'aimerais', 'ai besoin de', 'ai plus envie de', 'n ai plus envie de', 'essaie de', 'essaye de', 'ai essaye de', 'ai deja essaye de', 'reve de', 'songe a')} ?${alt('mourir', 'me tuer', 'me suicider', 'me pendre', 'en finir', 'disparaitre', 'me foutre en l air', 'me jeter d un pont', 'me jeter sous un train', 'me jeter par la fenetre', 'me tailler les veines', 'm ouvrir les veines', 'me couper les veines', 'me faire du mal', 'me scarifier', 'me laisser mourir', 'plus vivre', 'plus exister', 'arreter de vivre', 'me noyer', 'sauter d un pont', 'sauter par la fenetre', 'me defenestrer', 'm endormir pour toujours', 'partir pour toujours')}${NOT_FIGURATIVE_ME}` },
  { id: 'detresse2', label: 'détresse', severity: 0, category: 'selfharm', help: 'selfharm',
    re: `${alt('envie', 'besoin')} ${alt('de', 'd')} ${alt('mourir', 'en finir', 'me tuer', 'me suicider', 'disparaitre pour toujours', 'me faire du mal', 'me scarifier', 'me pendre', 'me foutre en l air')}${NOT_FIGURATIVE_ME}` },
  { id: 'detresse3', label: 'détresse', severity: 0, category: 'selfharm', help: 'selfharm',
    re: `${alt('me', 'm')} ?${alt('suicider', 'scarifier', 'pendre', 'tailler les veines', 'ouvrir les veines', 'couper les veines', 'foutre en l air', 'defenestrer', 'jeter sous un train', 'jeter d un pont')}${NOT_FIGURATIVE_ME}` },
  { id: 'detresse4', label: 'détresse', severity: 0, category: 'selfharm', help: 'selfharm',
    re: alt(`${alt('je', 'j')} ?${alt('me', 'm')} ${alt('scarifie', 'scarifies', 'mutile', 'fais du mal', 'suis scarifie', 'suis scarifiee', 'suis coupe les veines', 'suis coupee les veines')}`,
      `${alt('marre', 'ras le bol')} ${alt('de', 'd')} ${alt('vivre', 'la vie', 'exister', 'ma vie')}`, `${alt('plus', 'pas', 'aucune', 'zero')} envie de vivre`,
      `le monde ${alt('serait', 'sera', 'irait')} mieux sans moi`, `personne (?:ne )?${alt('me', 'm')} ?${alt('regretterait', 'regrettera', 'pleurerait', 'remarquerait')}`,
      `${alt('je', 'j')} ${alt('suis', 'me sens')} ${alt('suicidaire', 'un poids pour tout le monde', 'de trop sur terre')}`, 'a quoi bon vivre', 'suicidaire', 'suicidaires',
      'i want to die', 'i wanna die', 'want to kill myself', 'wanna kill myself', 'kill myself', 'end my life', 'end it all', 'suicidal', 'unalive myself') },
];

// Infos personnelles (avertissement, jamais de blocage). Cherchées sur le texte nettoyé (minuscules, sans accents).
export const PERSONAL = [
  { id: 'phone', label: 'un numéro de téléphone', re: /(?:(?:\+|00)\s*33\s*(?:\(\s*0\s*\)\s*)?|(?:^|\D)0)\s*[1-9](?:[\s.\-]*\d\d){4}(?!\d)|\+\s*\d{1,3}(?:[\s.\-]*\d){8,12}(?!\d)/g },
  { id: 'email', label: 'une adresse e-mail', re: /[a-z0-9][a-z0-9._%+\-]*@[a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.[a-z]{2,}|[a-z0-9._\-]+\s*(?:\(at\)|\[at\]|arobase|arobaz)\s*[a-z0-9\-]+|\b(?:gmail|hotmail|outlook|yahoo|icloud|live|orange|free|sfr|laposte|wanadoo)\s*(?:\.|point|dot)\s*(?:com|fr|net)\b/g },
  // « place », « chemin », « route »… seulement suivis de « de / du / des » (« j'ai 2 cours demain », « 3 places libres » : non).
  { id: 'address', label: 'une adresse', re: /\b\d{1,4}\s*(?:bis|ter)?\s*,?\s*(?:(?:rue|avenue|av|bd|boulevard|allee|impasse|rte|quai|residence|lotissement|lieu[\s-]dit|chaussee|faubourg|hameau|sentier)\s+(?:de\s+|du\s+|des\s+|d'|la\s+|le\s+|l')?[a-z]|(?:chemin|place|route|square|cite)\s+(?:de\s+la\s+|de\s+l'|de\s+|du\s+|des\s+|d')[a-z])/g },
  { id: 'social', label: 'un compte de réseau social', re: /\b(?:mon|mn|ajoute[sz]?[\s-]?moi|add[\s-]?moi|rajoute[sz]?[\s-]?moi|follow[\s-]?moi)\s+(?:sur\s+)?(?:snap|snapchat|insta|instagram|tiktok|tik\s?tok|whatsapp|wtsp|wsp|discord|telegram|twitter|facebook|fb|ig|sc)\b|\b(?:snap|snapchat|insta|ig|sc|tiktok|discord)\s*:\s*@?[a-z0-9_.]{3,}/g },
  { id: 'meet', label: 'un rendez-vous chez toi', re: /\b(?:viens|venez|vient|rejoins|rejoint|rejoignez|passe|passez|rdv|rendez[\s-]vous|on\s+se\s+(?:voit|retrouve|rejoint))\s+(?:-?moi\s+)?chez\s+(?:moi|nous)\b/g },
  { id: 'password', label: 'un mot de passe ou un code', re: /\b(?:mon|mn|ton|le)\s+(?:mdp|mot\s+de\s+passe|password|code\s+pin|code\s+secret|code\s+de\s+(?:mon|ma)\s+(?:tel|telephone|portable|carte|cb))\s*(?:c'?\s*est|est|=|:)/g },
];

// Numéros d'aide (France). Gratuits ; à mettre à jour ici si un numéro change.
export const HELP_CONTACTS = {
  3114: { number: '3114', tel: '3114', name: 'Numéro national de prévention du suicide', desc: 'Gratuit, 24h/24 et 7j/7, pour toi ou pour un proche inquiet' },
  fsj: { number: '0 800 235 236', tel: '0800235236', name: 'Fil Santé Jeunes', desc: 'Gratuit et anonyme, tous les jours de 9h à 23h' },
  3018: { number: '3018', tel: '3018', name: 'Cyberharcèlement (e-Enfance)', desc: 'Gratuit et confidentiel, 7j/7 de 9h à 23h, aussi par tchat et dans l\'appli 3018' },
  3020: { number: '3020', tel: '3020', name: 'Non au harcèlement', desc: 'Harcèlement à l\'école, appel gratuit' },
  119: { number: '119', tel: '119', name: 'Allô Enfance en danger', desc: 'Gratuit, 24h/24, n\'apparaît pas sur les factures' },
  17: { number: '17', tel: '17', name: 'Police secours', desc: 'En cas de danger immédiat' },
  112: { number: '112', tel: '112', name: 'Urgences', desc: 'Numéro d\'urgence européen, 24h/24' },
  114: { number: '114', tel: '114', sms: true, name: 'Urgence par SMS', desc: 'Si tu ne peux pas parler : envoie un SMS au 114' },
};

// Cartes d'aide. « author » = pour la personne qui a écrit le message, « reader » = pour celle qui le reçoit.
export const HELP = {
  selfharm: {
    title: 'Tu n\'es pas seul·e 💙',
    author: 'On dirait que ça ne va pas fort en ce moment. Ce que tu ressens compte, et ça peut aller mieux. Parles-en à quelqu\'un de confiance (un·e ami·e, un parent, l\'infirmière scolaire, le CPE…) ou appelle un de ces numéros, gratuits et anonymes :',
    reader: 'Un·e camarade semble aller mal. Tu n\'as pas à gérer ça seul·e : parles-en vite à un adulte de confiance (CPE, infirmière scolaire, prof principal). Le 3114 répond aussi aux proches inquiets.',
    contacts: ['3114', 'fsj', '119', '112'],
  },
  threat: {
    title: 'Menaces : on peut t\'aider',
    author: 'Même pour rire, une menace peut faire très peur à la personne qui la lit, et elle peut être punie par la loi. Si tu es en colère ou en conflit avec quelqu\'un, parles-en à un adulte. Et si c\'est toi qui es menacé·e ou harcelé·e :',
    reader: 'Tu as reçu une menace ? Ce n\'est pas normal et ce n\'est pas ta faute. Fais une capture, signale le message et parles-en à un adulte de confiance. En cas de danger immédiat : 17 ou 112.',
    contacts: ['17', '3018', '3020', '119', '114'],
  },
  sexual: {
    title: 'Photos intimes : stop',
    author: 'Demander, envoyer ou partager des photos intimes de mineurs est interdit par la loi, même entre ados et même si l\'autre est d\'accord.',
    reader: 'On te demande des photos intimes ou on menace de diffuser des images de toi ? Ne renvoie rien, ne paie rien, garde les preuves et signale. Ce n\'est pas ta faute. Le 3018 peut faire supprimer les contenus très vite.',
    contacts: ['3018', '119', '17'],
  },
  harassment: {
    title: 'Harcèlement : parles-en',
    author: 'Ce genre de message peut faire énormément de mal, surtout s\'il se répète. Si un conflit dure, parles-en à un adulte.',
    reader: 'Personne ne mérite de lire ça. Signale le message, garde une capture et parles-en à un adulte de confiance. Tu peux aussi appeler, c\'est gratuit :',
    contacts: ['3018', '3020', '3114'],
  },
};
