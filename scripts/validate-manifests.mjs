import { existsSync, readFileSync } from "node:fs";

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

const errors = [];

const pkg = readJson("package.json");
const serverJson = readJson("server.json");
const glamaJson = readJson("glama.json");

if (!pkg.mcpName) {
  errors.push("package.json is missing required 'mcpName' property.");
}
if (pkg.mcpName !== serverJson.name) {
  errors.push(
    `package.json mcpName (${pkg.mcpName}) does not match server.json name (${serverJson.name}).`,
  );
}
if (!/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(serverJson.name ?? "")) {
  errors.push(`server.json name (${serverJson.name}) does not match reverse-DNS format.`);
}
if (pkg.version !== serverJson.version) {
  errors.push(
    `package.json version (${pkg.version}) does not match server.json version (${serverJson.version}).`,
  );
}
if (
  typeof serverJson.description !== "string" ||
  serverJson.description.length === 0 ||
  serverJson.description.length > 100
) {
  errors.push(
    `server.json description must be 1..100 characters (got ${serverJson.description?.length ?? 0}).`,
  );
}
if (
  serverJson.title &&
  (typeof serverJson.title !== "string" || serverJson.title.length > 100)
) {
  errors.push("server.json title must be <= 100 characters.");
}

const npmPkg = serverJson.packages?.find((p) => p.registryType === "npm");
if (!npmPkg) {
  errors.push("server.json packages must include an npm package entry.");
} else {
  if (npmPkg.identifier !== pkg.name) {
    errors.push(
      `server.json npm identifier (${npmPkg.identifier}) does not match package.json name (${pkg.name}).`,
    );
  }
  if (npmPkg.version !== pkg.version) {
    errors.push(
      `server.json npm package version (${npmPkg.version}) does not match package.json version (${pkg.version}).`,
    );
  }
}

if (
  !Array.isArray(glamaJson.maintainers) ||
  glamaJson.maintainers.length === 0 ||
  glamaJson.maintainers.some((m) => typeof m !== "string" || m.trim().length === 0)
) {
  errors.push("glama.json must declare at least one GitHub maintainer username.");
}

if (!existsSync("Dockerfile")) {
  errors.push("Dockerfile is missing from repository root.");
}

if (errors.length > 0) {
  console.error("Manifest validation failed:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Manifests valid: ${serverJson.name}@${serverJson.version} (npm: ${pkg.name}, description: ${serverJson.description.length}/100 chars, maintainers: ${glamaJson.maintainers.join(", ")})`,
);
