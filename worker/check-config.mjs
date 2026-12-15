import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const tomlPath = path.join(here, 'wrangler.toml')

if (!fs.existsSync(tomlPath)) {
  console.error(`Missing ${tomlPath}`)
  process.exit(1)
}

const content = fs.readFileSync(tomlPath, 'utf8')
const required = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'ALLOWED_ORIGIN']
const errors = []

for (const key of required) {
  const match = content.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, 'm'))
  if (!match) {
    errors.push(`${key} is missing in worker/wrangler.toml.`)
    continue
  }
  const value = match[1].trim()
  if (!value) {
    errors.push(`${key} is empty in worker/wrangler.toml.`)
  } else if (value.includes('your-')) {
    errors.push(`${key} still contains a placeholder ("${value}"). Replace it with your real value.`)
  }
}

if (errors.length > 0) {
  console.error('Worker configuration check failed:')
  for (const err of errors) console.error(`  - ${err}`)
  console.error('\nEdit worker/wrangler.toml before running `npx wrangler deploy`.')
  process.exit(1)
}

console.log('worker/wrangler.toml configuration looks valid.')
