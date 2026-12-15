// Rules for a NEW password (sign-up, change). Existing accounts keep logging in with the password they have.
// The password also encrypts the private key, so a guessable one is worth much more than a short delay to an attacker.
export const MIN_PASSWORD = 10;

// The passwords everyone tries first (French and international), compared without digits or signs around them.
const COMMON = new Set(('password passwort motdepasse monmotdepasse azerty azertyuiop qwerty qwertyuiop qwertz qsdfghjklm wxcvbn soleil doudou loulou '
  + 'chouchou marseille paris france bonjour bonjourbonjour jetaime jetaimejetaime iloveyou iloveyouiloveyou welcome admin administrateur football '
  + 'basketball rugby princesse princess superman batman spiderman pokemon pikachu minecraft fortnite roblox dragon naruto onepiece dragonball '
  + 'starwars doraemon sunshine monkey chocolat nutella camille nicolas thomas lycee college classe classconnect terminale premiere seconde '
  + 'azertyazerty passwordpassword motdepassemotdepasse letmein trustno liverpool barcelone realmadrid psg allezlom parissaintgermain '
  + 'tiktok snapchat instagram facebook youtube google whatever secret secretsecret vacances maman papa mamanpapa papamaman').split(' '));
const plainText = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+$/, '')
  .replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/[!1]/g, 'i').replace(/0/g, 'o').replace(/[$5]/g, 's');

const RUNS = ['abcdefghijklmnopqrstuvwxyz', '01234567890123456789', 'azertyuiopqsdfghjklmwxcvbn', 'qwertyuiopasdfghjklzxcvbnm'];
const isRun = (s) => RUNS.some((r) => r.includes(s) || [...r].reverse().join('').includes(s));

/** Why this new password is refused ('' = fine). `names`: pseudo, e-mail… that it must not be built on. */
export function passwordProblem(password, names = []) {
  const p = String(password);
  if (p.length < MIN_PASSWORD) return `Mot de passe : ${MIN_PASSWORD} caractères minimum. Astuce : trois mots sans rapport, comme « nuage-cactus-vélo » 🙂`;
  const low = p.toLowerCase();
  const strip = (s) => s.replace(/^[^a-z]+|[^a-z]+$/g, '');
  if (new Set(low).size < 5 || isRun(low) || COMMON.has(strip(low.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) || COMMON.has(strip(plainText(p))) || COMMON.has(plainText(p).replace(/[^a-z]/g, ''))) {
    return 'Ce mot de passe fait partie des premiers qu\'un pirate essaie. Choisis-en un autre, par exemple trois mots sans rapport.';
  }
  for (const n of names) {
    const base = String(n || '').toLowerCase().split('@')[0];
    if (base.length >= 4 && low.includes(base) && low.replace(base, '').replace(/[^a-z]/g, '').length < 6) {
      return 'Ton mot de passe ressemble trop à ton pseudo ou à ton adresse : choisis autre chose.';
    }
  }
  return '';
}
