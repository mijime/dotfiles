// @ts-nocheck
// dsh_task: delegate a self-contained task to a DeepSeek Harness (dsh) agent
// running in the local podman container, using the same workspace path as the
// host.
import { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import { stat } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, resolve, sep } from "node:path"

const CONTAINER = process.env.DSH_CONTAINER ?? "dsh-web"
const PROFILE = process.env.DSH_PROFILE ?? "headless"
const BASE_PATCH = process.env.DSH_PATCH ?? "/config/dsh-provider.patch.yml"
const WORKSPACE = process.env.DSH_WORKSPACE ?? join(homedir(), "src")
const TIMEOUT_MS = Number(process.env.DSH_TIMEOUT_MS ?? 900000)

const SCRIPT = `
patch=""
if [ -n "\${DSH_TASK_PROVIDER:-}" ] && [ -n "\${DSH_TASK_MODEL:-}" ]; then
  patch="/data/.dsh-task-\$\$.yml"
  printf -- '- id: agent-default-model\\n  config:\\n    provider: %s\\n    model: %s\\n' \\
    "\$DSH_TASK_PROVIDER" "\$DSH_TASK_MODEL" > "\$patch" || exit 1
fi
if [ -n "\$patch" ]; then
  dsh --profile "\$DSH_TASK_PROFILE" --patch "\$DSH_TASK_BASE_PATCH" --patch "\$patch" \${DSH_TASK_JSON:+--json} -
else
  dsh --profile "\$DSH_TASK_PROFILE" --patch "\$DSH_TASK_BASE_PATCH" \${DSH_TASK_JSON:+--json} -
fi
rc=\$?
[ -n "\$patch" ] && rm -f "\$patch"
exit \$rc
`

function run(args, { stdin, signal }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("podman", args, { stdio: ["pipe", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS)
    const onAbort = () => child.kill("SIGKILL")

    child.stdout.on("data", (chunk) => (stdout += chunk.toString()))
    child.stderr.on("data", (chunk) => (stderr += chunk.toString()))
    signal?.addEventListener("abort", onAbort)
    child.on("error", (error) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      rejectPromise(error)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      resolvePromise({ code: code ?? -1, stdout, stderr })
    })
    child.stdin.end(stdin ?? "")
  })
}

function tail(text, limit = 4000) {
  const trimmed = text.trim()
  return trimmed.length > limit ? `…${trimmed.slice(-limit)}` : trimmed
}

async function resolveCwd(requested) {
  const cwd = resolve(requested ?? WORKSPACE)
  const root = resolve(WORKSPACE)
  if (!isAbsolute(cwd)) throw new Error(`dsh_task: cwd must be absolute: ${requested}`)
  if (cwd !== root && !cwd.startsWith(root + sep)) {
    throw new Error(
      `dsh_task: ${cwd} is outside the dsh workspace ${root}. ` +
        `The dsh container only mounts that directory; pass cwd inside it.`,
    )
  }
  const info = await stat(cwd).catch(() => undefined)
  if (!info?.isDirectory()) throw new Error(`dsh_task: not a directory: ${cwd}`)
  return cwd
}

export default Plugin.define({
  id: "dsh-task",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "dsh_task",
        description:
          "Delegate one self-contained coding task to a DeepSeek Harness (dsh) agent in the local podman container. " +
          "The child runs with a fresh context, its own tools, and the same filesystem view as the host under ~/src. " +
          "Use it for independent work that can be described in a single prompt: investigations, test runs, " +
          "small isolated changes. It returns only the final answer, so state the expected output format in the task. " +
          "The child cannot ask you questions and does not see this conversation.",
        input: {
          type: "object",
          properties: {
            task: {
              type: "string",
              description:
                "Complete, self-contained instructions for the child agent. Include the goal, constraints, " +
                "and the exact output you want back.",
            },
            cwd: {
              type: "string",
              description:
                "Absolute working directory for the child. Must be inside the dsh workspace (~/src). " +
                "Defaults to that workspace root.",
            },
            model: {
              type: "string",
              description:
                "Optional model route as provider/model, for example opencode-go/beam-free. " +
                "Defaults to the dsh profile's configured model.",
            },
            json: {
              type: "boolean",
              description: "Return newline-delimited run events instead of the final message.",
            },
          },
          required: ["task"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const task = typeof input.task === "string" ? input.task.trim() : ""
          if (!task) throw new Error("dsh_task: task is required")

          let provider = ""
          let model = ""
          if (typeof input.model === "string" && input.model.includes("/")) {
            provider = input.model.slice(0, input.model.indexOf("/"))
            model = input.model.slice(input.model.indexOf("/") + 1)
          }

          let sessionDir
          try {
            const session = await ctx.session.get({ sessionID: context.sessionID })
            sessionDir = session?.location?.directory
          } catch {
            sessionDir = undefined
          }

          const cwd = await resolveCwd(input.cwd ?? sessionDir)
          const result = await run(
            [
              "exec",
              "-i",
              "-w",
              cwd,
              "-e",
              `DSH_TASK_PROFILE=${PROFILE}`,
              "-e",
              `DSH_TASK_BASE_PATCH=${BASE_PATCH}`,
              "-e",
              `DSH_TASK_PROVIDER=${provider}`,
              "-e",
              `DSH_TASK_MODEL=${model}`,
              "-e",
              `DSH_TASK_JSON=${input.json ? "1" : ""}`,
              CONTAINER,
              "sh",
              "-lc",
              SCRIPT,
            ],
            { stdin: task, signal: context.signal },
          )

          if (result.code !== 0) {
            const detail = [tail(result.stderr), tail(result.stdout)].filter(Boolean).join("\n")
            throw new Error(
              `dsh_task failed (exit ${result.code}) in ${cwd}` +
                (detail ? `\n${detail}` : " (no output; is the dsh container running?)"),
            )
          }

          const answer = result.stdout.trim()
          return {
            content: answer || "(dsh returned no output)",
          }
        },
      })
    })
  },
})
