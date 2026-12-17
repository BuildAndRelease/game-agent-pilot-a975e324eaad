import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const writeMode = process.argv.includes("--write");
const fail = (message) => {
  throw new Error(message);
};
const readJSON = async (relative) =>
  JSON.parse(await fs.readFile(path.join(root, relative), "utf8"));
const writeJSON = async (relative, value) =>
  fs.writeFile(
    path.join(root, relative),
    JSON.stringify(value, null, 2) + "\n",
  );
const pathParts = (value) => {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*){0,7}$/.test(value)
  )
    fail(`invalid JSON path: ${String(value)}`);
  return value.split(".");
};
const extract = (document, valuePath) => {
  let current = document;
  for (const part of pathParts(valuePath)) {
    if (!current || typeof current !== "object" || !(part in current))
      return { found: false };
    current = current[part];
  }
  return { found: true, value: current };
};
const schemaType = (schema, valuePath) => {
  let current = schema;
  for (const part of ["data", ...pathParts(valuePath)]) {
    current = current?.properties?.[part];
    if (!current) fail(`schema field does not exist: data.${valuePath}`);
  }
  return current.type;
};
const compare = (a, b, type) => {
  const left = type === "string" ? String(a) : Number(a);
  const right = type === "string" ? String(b) : Number(b);
  return left < right ? -1 : left > right ? 1 : 0;
};
const buildRanking = (saves, ranking) => {
  const keys = [
    {
      path: ranking.value_path,
      type: ranking.value_type,
      order: ranking.order,
    },
  ];
  if (ranking.secondary_path) {
    keys.push({
      path: ranking.secondary_path,
      type: ranking.secondary_type || "integer",
      order: ranking.secondary_order,
    });
  }
  const entries = [];
  for (const save of saves) {
    const eligibility = extract(save.data, ranking.eligibility_path);
    if (
      !eligibility.found ||
      eligibility.value !== ranking.eligibility_equals
    )
      continue;
    const values = keys.map((key) => {
      const result = extract(save.data, key.path);
      if (!result.found) fail(`ranking case missing ${key.path}`);
      return result.value;
    });
    entries.push({ user_id: save.user_id, values });
  }
  entries.sort((a, b) => {
    for (let index = 0; index < keys.length; index += 1) {
      const result = compare(
        a.values[index],
        b.values[index],
        keys[index].type,
      );
      if (result) return keys[index].order === "desc" ? -result : result;
    }
    return a.user_id.localeCompare(b.user_id);
  });
  let rank = 1;
  let tieGroup = 1;
  return entries.map((entry, index) => {
    if (index > 0) {
      const tied = keys.every(
        (key, keyIndex) =>
          compare(
            entries[index - 1].values[keyIndex],
            entry.values[keyIndex],
            key.type,
          ) === 0,
      );
      if (!tied) {
        rank = index + 1;
        tieGroup += 1;
      }
    }
    return { user_id: entry.user_id, rank, tie_group: tieGroup };
  });
};

const manifest = await readJSON("game.manifest.json");
const schema = await readJSON(manifest.save_schema);
const ranking = manifest.ranking;
const rewardTargets = manifest.reward_targets;
if (rewardTargets) {
  const canonicalDailyFields = {
    "daily.participated": "boolean",
    "daily.completed_runs": "integer",
    "daily.play_seconds": "integer",
    "daily.primary_progress": "integer",
  };
  const tasks = Array.isArray(rewardTargets.daily_tasks)
    ? rewardTargets.daily_tasks
    : [];
  const ids = new Set();
  for (const task of tasks) {
    if (!/^[a-z][a-z0-9-]{2,63}$/.test(task?.id || "") || ids.has(task.id))
      fail("daily task id invalid or duplicate");
    ids.add(task.id);
    if (typeof task.label !== "string" || !task.label.trim())
      fail(`daily task ${task.id} label missing`);
    const type = canonicalDailyFields[task.field];
    if (!type || schemaType(schema, task.field) !== type)
      fail(`daily task ${task.id} field/type invalid`);
    if (type === "boolean") {
      if (task.operator !== "eq" || typeof task.value !== "boolean")
        fail(`daily task ${task.id} boolean condition invalid`);
    } else if (
      !["gt", "gte", "eq", "lte", "lt"].includes(task.operator) ||
      typeof task.value !== "number" ||
      !Number.isInteger(task.value)
    ) {
      fail(`daily task ${task.id} numeric condition invalid`);
    }
  }
  if (tasks.length) {
    if (!rewardTargets.daily_task_fixture)
      fail("daily_task_fixture missing");
    const fixture = await readJSON(rewardTargets.daily_task_fixture);
    if (!Array.isArray(fixture.saves) || fixture.saves.length < 2)
      fail("daily task fixture requires at least two saves");
    if (!Array.isArray(fixture.expected) || fixture.expected.length !== fixture.saves.length)
      fail("daily task fixture expected count mismatch");
    const expected = new Map(fixture.expected.map((item) => [item.user_id, item.task_ids]));
    const covered = new Set();
    for (const save of fixture.saves) {
      if (!save?.user_id || !expected.has(save.user_id))
        fail("daily task fixture user mismatch");
      const actual = [];
      for (const task of tasks) {
        const observed = extract(save.data, task.field);
        if (!observed.found) continue;
        let matched = false;
        if (task.operator === "eq") matched = observed.value === task.value;
        else if (typeof observed.value === "number")
          matched =
            task.operator === "gt" ? observed.value > task.value :
            task.operator === "gte" ? observed.value >= task.value :
            task.operator === "lte" ? observed.value <= task.value :
            observed.value < task.value;
        if (matched) {
          actual.push(task.id);
          covered.add(task.id);
        }
      }
      if (JSON.stringify(actual) !== JSON.stringify(expected.get(save.user_id)))
        fail(`daily task fixture mismatch for ${save.user_id}`);
    }
    for (const task of tasks)
      if (!covered.has(task.id)) fail(`daily task fixture does not cover ${task.id}`);
  }
}
if (!ranking) fail("game.manifest.json must declare ranking");
if (!ranking.enabled) {
  console.log("contract: leaderboard disabled");
  process.exit(0);
}
if (
  ranking.value_path !== "leaderboard.value" ||
  ranking.eligibility_path !== "leaderboard.eligible"
)
  fail("ranking must use standard leaderboard.value and leaderboard.eligible");
if (!["integer", "number", "string"].includes(ranking.value_type))
  fail("invalid ranking.value_type");
if (!["asc", "desc"].includes(ranking.order))
  fail("invalid ranking.order");
if (ranking.ties !== "shared_rank")
  fail("only shared_rank is supported");
if (ranking.secondary_path && ranking.secondary_path !== "leaderboard.secondary_value")
  fail("secondary_path must be leaderboard.secondary_value");
if (schemaType(schema, ranking.value_path) !== ranking.value_type)
  fail("ranking value type does not match schema");
if (schemaType(schema, ranking.eligibility_path) !== "boolean")
  fail("eligibility field must be boolean");
if (
  ranking.secondary_path &&
  schemaType(schema, ranking.secondary_path) !==
    (ranking.secondary_type || "integer")
)
  fail("secondary ranking type does not match schema");
if (typeof manifest.ranking_fixture !== "string" || !manifest.ranking_fixture.trim())
  fail("game.manifest.json must declare ranking_fixture");

const generated = {
  leaderboard: {
    enabled: true,
    save_slot: "default",
    eligibility: {
      path: ranking.eligibility_path,
      equals: ranking.eligibility_equals,
    },
    sort: [
      {
        path: ranking.value_path,
        type: ranking.value_type,
        order: ranking.order,
      },
      ...(ranking.secondary_path
        ? [
            {
              path: ranking.secondary_path,
              type: ranking.secondary_type || "integer",
              order: ranking.secondary_order,
            },
          ]
        : []),
    ],
    ties: ranking.ties,
    rank_style: "competition",
    summary: {
      label: ranking.label,
      description: ranking.description,
    },
  },
};
if (writeMode) await writeJSON(manifest.ruleset, generated);
const ruleset = await readJSON(manifest.ruleset);
const rule = ruleset.leaderboard || ruleset;
if (
  JSON.stringify(rule.sort) !== JSON.stringify(generated.leaderboard.sort) ||
  JSON.stringify(rule.eligibility) !==
    JSON.stringify(generated.leaderboard.eligibility)
)
  fail("ruleset is stale; run npm run contract:build");

const cases = await readJSON(manifest.ranking_fixture);
const actual = buildRanking(cases.saves, ranking);
if (JSON.stringify(actual) !== JSON.stringify(cases.expected))
  fail(
    `ranking fixture mismatch\nexpected ${JSON.stringify(cases.expected)}\nactual   ${JSON.stringify(actual)}`,
  );
console.log("contract: valid");
