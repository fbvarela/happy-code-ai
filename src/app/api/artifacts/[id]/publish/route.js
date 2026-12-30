import { requireAuth } from "@/utils/auth";
import sql from "@/utils/db";
import { octokitForUser, commitFiles } from "@/lib/github";
import { getRenderer } from "@/lib/renderers";
import { safeRepoPath } from "@/lib/safe-path";
import { skillPublishError, skillPathOverrideError, resolvePublishRepo } from "@/lib/artifact-help";

/** POST /api/artifacts/:id/publish
 *  body: { repo: "owner/name", path?, message?, branch?, values? }
 *  Commits the rendered artifact via the GitHub Contents API (no clone). */
export async function POST(request, { params }) {
  const { session, error } = await requireAuth();
  if (error) return error;
  const { id } = await params;

  const body = await request.json().catch(() => ({}));

  const rows = await sql`SELECT * FROM artifacts WHERE id = ${id} AND user_id = ${session.userId}`;
  if (!rows.length) return Response.json({ error: "Not found" }, { status: 404 });
  const artifact = rows[0];

  const repo = resolvePublishRepo(artifact, body?.repo, session.githubLogin);
  if (!repo.includes("/")) {
    return Response.json({ error: "repo must be 'owner/name'" }, { status: 400 });
  }
  const [owner, repoName] = repo.split("/");

  // Do not commit a skill that the Agent Skills format would reject.
  const skillError = skillPublishError(artifact);
  if (skillError) {
    return Response.json({ error: "Invalid skill", message: skillError }, { status: 400 });
  }

  const pathError = skillPathOverrideError(artifact, body?.path);
  if (pathError) {
    return Response.json({ error: "Path override not allowed", message: pathError }, { status: 400 });
  }

  const renderer = getRenderer(artifact.target);
  const { files: rendered } = renderer.render(artifact, body?.values || {});
  // Optional override applies to the primary file path only. Validate it —
  // it's raw client input (traversal here would write outside the intended
  // artifact directory).
  let files = rendered;
  if (body?.path) {
    const overridden = safeRepoPath(body.path);
    if (!overridden) {
      return Response.json({ error: "Unsafe file path", path: body.path }, { status: 400 });
    }
    files = [{ ...rendered[0], path: overridden }, ...rendered.slice(1)];
  }
  const branch = body?.branch || undefined;
  const message = body?.message || `Add ${artifact.name} (${artifact.type}) via Happy Code`;

  try {
    const octokit = await octokitForUser(session.userId);

    // Multiple files → atomic commit via Git Data API. Single file → Contents API.
    if (files.length > 1) {
      const out = await commitFiles(octokit, { owner, repo: repoName, branch, message, files });
      return Response.json({ path: files[0].path, paths: files.map((f) => f.path), branch: out.branch, commit: out.commit });
    }

    const filePath = files[0].path;
    let sha;
    try {
      const { data } = await octokit.repos.getContent({ owner, repo: repoName, path: filePath, ref: branch });
      if (!Array.isArray(data) && data.sha) sha = data.sha;
    } catch (e) {
      if (e.status !== 404) throw e; // 404 = new file, fine
    }
    const res = await octokit.repos.createOrUpdateFileContents({
      owner, repo: repoName, path: filePath, message,
      content: Buffer.from(files[0].content, "utf8").toString("base64"),
      sha, branch,
    });
    return Response.json({
      path: filePath, branch: branch || null,
      commit: res.data.commit?.html_url, contentUrl: res.data.content?.html_url,
    });
  } catch (err) {
    console.error("publish failed:", err);
    const status = err.status === 409 ? 409 : 502;
    return Response.json({ error: "Publish failed", message: String(err.message || err) }, { status });
  }
}
