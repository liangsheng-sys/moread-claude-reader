// Loaded explicitly in a Pi process with extension discovery and built-in tools off.
import fs from 'node:fs'
import { readerMcp } from '../server/reader-rpc.js'

export default function register(pi) {
  const { url, tools } = JSON.parse(fs.readFileSync(process.env.MOREAD_PI_TOOLS, 'utf8'))
  for (const tool of tools) pi.registerTool({
    name: tool.name, label: tool.name, description: tool.description, parameters: tool.inputSchema,
    async execute(_callId, args) {
      const r = await readerMcp(url, tool.name, args)
      if (r.isError) throw Error(r.content[0]?.text || tool.name)
      return { content: r.content, details: {} }
    },
  })
}
