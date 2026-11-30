const MAX_EXCERPT = 200
const MENTION_CONCURRENCY = 4
const MAX_COMMENT_CACHE = 200

/**
 * Raw comments per issue, keyed by the issue's `updated` field. If an issue
 * has not changed since the last poll, its comments are reused and a steady
 * state costs one JQL request instead of one per issue.
 */
const commentCache = new Map()

/** Walks an ADF body looking for a real mention of the given accountId. */
export function mentionsMe(body, accountId) {
  const id = String(accountId ?? '')
  if (!id || body === null || body === undefined) return false

  // Jira Server / Data Center returns plain text with wiki-style mentions.
  if (typeof body === 'string') {
    return body.includes(`[~accountId:${id}]`) || body.includes(`[~${id}]`)
  }

  let found = false
  const walk = (node) => {
    if (found || !node || typeof node !== 'object') return
    if (node.type === 'mention' && node.attrs?.id === id) {
      found = true
      return
    }
    for (const child of node.content ?? []) walk(child)
  }
  walk(body)
  return found
}

/** Flattens an ADF document into readable text, for the excerpt. */
export function adfToText(node) {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'mention') return node.attrs?.text ?? node.attrs?.displayName ?? ''
  if (node.type === 'hardBreak') return ' '
  const children = (node.content ?? []).map(adfToText).join('')
  return node.type === 'paragraph' || node.type === 'heading' ? `${children} ` : children
}

async function mapLimit(items, limit, mapper) {
  let cursor = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await mapper(items[index])
    }
  })
  await Promise.all(workers)
}

/**
 * Real mentions: issues whose comments (not authored by the user) contain a
 * mention of their accountId within the window. The JQL only narrows the set.
 */
export async function buildMentions({ jira, accountId, days = 14 }) {
  const candidates = await jira.searchMentions({ accountId, days })
  if (candidates.failed) {
    throw new Error(candidates.errors?.join('; ') || 'Jira no acepto la consulta de menciones')
  }

  const since = Date.now() - days * 24 * 60 * 60 * 1000
  const mentions = []

  await mapLimit(candidates.issues, MENTION_CONCURRENCY, async (issue) => {
    const updated = issue.fields?.updated ?? ''
    const cached = commentCache.get(issue.key)
    let comments = cached && cached.updated === updated ? cached.comments : null

    if (!comments) {
      try {
        comments = await jira.getIssueComments(issue.key)
      } catch {
        return
      }
      if (commentCache.size >= MAX_COMMENT_CACHE) {
        commentCache.delete(commentCache.keys().next().value)
      }
      commentCache.set(issue.key, { updated, comments })
    }

    for (const comment of comments) {
      if (comment.author?.accountId === accountId) continue
      const created = Date.parse(comment.created ?? '')
      if (!Number.isFinite(created) || created < since) continue
      if (!mentionsMe(comment.body, accountId)) continue

      mentions.push({
        id: `${issue.key}:${comment.id}`,
        issueKey: issue.key,
        summary: issue.fields?.summary ?? '',
        status: issue.fields?.status?.name ?? '',
        author: comment.author?.displayName ?? '',
        created: comment.created,
        excerpt: adfToText(comment.body).replace(/\s+/g, ' ').trim().slice(0, MAX_EXCERPT),
      })
    }
  })

  mentions.sort((a, b) => String(b.created).localeCompare(String(a.created)))

  return { jql: candidates.jql, days, mentions, total: mentions.length }
}
