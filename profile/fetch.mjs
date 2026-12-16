// Reads public GitHub data for the configured user and saves it to profile/data/github.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('profile/config.json', root), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: GITHUB_TOKEN is not set, skipping. render.mjs will use the last saved data or sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub API: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

const login = config.username;

const { user } = await gql(`query($login: String!) {
  user(login: $login) {
    name
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      contributionYears
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
  }
}`, { login });
if (!user) throw new Error(`GitHub user ${login} not found`);

// The API only returns one year at a time, so all-time commits are summed per year.
let commits = 0;
for (const year of user.contributionsCollection.contributionYears) {
  const { user: y } = await gql(`query($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) { contributionsCollection(from: $from, to: $to) { totalCommitContributions } }
  }`, { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` });
  commits += y.contributionsCollection.totalCommitContributions;
}

const repos = [];
for (let after = null; ;) {
  const { user: page } = await gql(`query($login: String!, $after: String) {
    user(login: $login) {
      repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { name isFork stargazerCount languages(first: 20) { edges { size node { name } } } }
      }
    }
  }`, { login, after });
  const r = page.repositories;
  repos.push(...r.nodes);
  if (!r.pageInfo.hasNextPage) break;
  after = r.pageInfo.endCursor;
}

const languages = {};
for (const repo of repos) {
  if (repo.isFork) continue;
  for (const { size, node } of repo.languages.edges) languages[node.name] = (languages[node.name] ?? 0) + size;
}

const cal = user.contributionsCollection.contributionCalendar;
const data = {
  fetchedAt: new Date().toISOString(),
  login,
  name: user.name,
  followers: user.followers.totalCount,
  totals: {
    commits,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    repos: repos.length,
  },
  calendar: {
    total: cal.totalContributions,
    days: cal.weeks.flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount })),
  },
  languages: Object.entries(languages).map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
};

await mkdir(new URL('profile/data/', root), { recursive: true });
await writeFile(new URL('profile/data/github.json', root), JSON.stringify(data, null, 2) + '\n');
console.log(`fetch: saved ${login}: ${commits} commits, ${repos.length} repos, ${cal.totalContributions} contributions this year.`);
