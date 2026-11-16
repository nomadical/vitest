import type { TestFsStructure } from '../../test-utils'
import { expect, test } from 'vitest'
import { instances, runInlineBrowserTests } from './utils'

async function runBrowserTests(
  structure: TestFsStructure,
  browser: Parameters<typeof runInlineBrowserTests>[1]['browser'] = {},
) {
  return runInlineBrowserTests(structure, {
    reporters: 'default',
    browser: {
      ui: false,
      instances: instances.slice(0, 1),
      screenshotFailures: false,
      ...browser,
    },
  })
}

function extractPageTrees(stderr: string) {
  return [...stderr.matchAll(/\nPage at test end:\n.*?\n\n/gs)].map((match) => match[0].trim())
}

function extractTimelines(stderr: string) {
  return [...stderr.matchAll(/\nTrace\b.*?\n\n/gs)].map((match) => {
    const [title, ...lines] = match[0].trim().split('\n')
    const rows = lines.map((line) =>
      line
        .trim()
        .replace(/\d+(\.\d+)?m?s\b/g, '<time>')
        // columns can differ between browsers
        .replace(/(\.test\.ts:\d+):\d+/g, '$1')
        .split(/ {2,}/),
    )
    const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i]?.length ?? 0)))
    const table = rows.map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths[i]))
        .join('  ')
        .trimEnd(),
    )
    return [title, ...table].join('\n')
  })
}

test('prints trace timeline on failure', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { expect, test } from 'vitest'
      import { page } from 'vitest/browser'

      test('pass', async () => {
        document.body.innerHTML = '<button>Load</button>'
        await page.getByRole('button').click()
      })

      test('fail', async () => {
        document.body.innerHTML = '<button>Load</button>'
        await page.mark('load', async () => {
          await page.getByRole('button').click()
          await expect.element(page.getByRole('button')).toHaveTextContent('Load')
        })
        await new Promise(resolve => setTimeout(resolve, 300))
        await page.mark('after wait')
        await expect.element(page.getByRole('button'), { timeout: 100, message: 'button done' }).toHaveTextContent('Done')
      })
    `,
  })

  expect(extractTimelines(stderr)).toMatchInlineSnapshot(`
    [
      "Trace:
    step                             locator              start    duration  location
    load                             -                    +<time>  <time>    basic.test.ts:12
    ├── click                        getByRole('button')  +<time>  <time>    basic.test.ts:13
    └── toHaveTextContent            getByRole('button')  +<time>  <time>    basic.test.ts:14
    after wait                       -                    +<time>  -         basic.test.ts:17
    button done (toHaveTextContent)  getByRole('button')  +<time>  <time>    basic.test.ts:18",
    ]
  `)
})

test('prints trace timeline for a failure outside trace steps', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { expect, test } from 'vitest'
      import { page } from 'vitest/browser'

      test('fail', async () => {
        document.body.innerHTML = '<button>Load</button>'
        await page.getByRole('button').click()
        expect(1).toBe(2)
      })
    `,
  })

  expect(extractTimelines(stderr)).toMatchInlineSnapshot(`
    [
      "Trace:
    step   locator              start    duration  location
    click  getByRole('button')  +<time>  <time>    basic.test.ts:7",
    ]
  `)
})

test('prints only the last steps of a long trace', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { expect, test } from 'vitest'
      import { page } from 'vitest/browser'

      test('fail', async () => {
        await page.mark('group', async () => {
          for (let i = 1; i <= 4; i++) {
            await page.mark('inner ' + i)
          }
        })
        for (let i = 1; i <= 7; i++) {
          await page.mark('outer ' + i)
        }
        expect(1).toBe(2)
      })
    `,
  })

  expect(extractTimelines(stderr)).toMatchInlineSnapshot(`
    [
      "Trace:
    step                 start    duration  location
    ... 2 earlier steps
    ├── inner 2          +<time>  -         basic.test.ts:8
    ├── inner 3          +<time>  -         basic.test.ts:8
    └── inner 4          +<time>  -         basic.test.ts:8
    outer 1              +<time>  -         basic.test.ts:12
    outer 2              +<time>  -         basic.test.ts:12
    outer 3              +<time>  -         basic.test.ts:12
    outer 4              +<time>  -         basic.test.ts:12
    outer 5              +<time>  -         basic.test.ts:12
    outer 6              +<time>  -         basic.test.ts:12
    outer 7              +<time>  -         basic.test.ts:12",
    ]
  `)
})

test('prints trace timeline of each attempt', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { expect, test } from 'vitest'
      import { page } from 'vitest/browser'

      test('fail', { retry: 1 }, async () => {
        document.body.innerHTML = '<button>Load</button>'
        await page.getByRole('button').click()
        expect(1).toBe(2)
      })
    `,
  })

  expect(extractTimelines(stderr)).toMatchInlineSnapshot(`
    [
      "Trace:
    step   locator              start    duration  location
    click  getByRole('button')  +<time>  <time>    basic.test.ts:7",
      "Trace (retry 1):
    step   locator              start    duration  location
    click  getByRole('button')  +<time>  <time>    basic.test.ts:7",
    ]
  `)
})

test('prints the page at test end under the trace timeline', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { expect, test } from 'vitest'
      import { page } from 'vitest/browser'

      test('fail', async () => {
        document.body.innerHTML = '<h1>Counter</h1><button>Count: 2</button>'
        await page.getByRole('button').click()
        expect(1).toBe(2)
      })
    `,
  })

  expect(extractPageTrees(stderr)).toMatchInlineSnapshot(`
    [
      "Page at test end:
      - heading "Counter" [level=1]
      - button "Count: 2"",
    ]
  `)
})

test('prints the page at test end without trace steps', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { expect, test } from 'vitest'

      test('fail', () => {
        document.body.innerHTML = '<button>Done</button>'
        expect(1).toBe(2)
      })
    `,
  })

  expect(extractTimelines(stderr)).toEqual([])
  expect(extractPageTrees(stderr)).toMatchInlineSnapshot(`
    [
      "Page at test end:
      - button "Done"",
    ]
  `)
})

test('does not print the page when the error already has an aria tree', async () => {
  const { stderr } = await runBrowserTests({
    'basic.test.ts': /* ts */ `
      import { test } from 'vitest'
      import { page } from 'vitest/browser'

      test('fail', async () => {
        document.body.innerHTML = '<button>Done</button>'
        page.getByRole('link').element()
      })
    `,
  })

  expect(stderr).toMatch(/Cannot find element with locator: getByRole\('link'\)\n\nARIA tree:/)
  expect(extractPageTrees(stderr)).toEqual([])
})

test('prints the page when the error has only html', async () => {
  const { stderr } = await runBrowserTests(
    {
      'basic.test.ts': /* ts */ `
        import { test } from 'vitest'
        import { page } from 'vitest/browser'

        test('fail', async () => {
          document.body.innerHTML = '<button>Done</button>'
          page.getByRole('link').element()
        })
      `,
    },
    { locators: { errorFormat: 'html' } },
  )

  expect(extractPageTrees(stderr)).toMatchInlineSnapshot(`
    [
      "Page at test end:
      - button "Done"",
    ]
  `)
})

test('does not print the page when aria snapshots are disabled', async () => {
  const { stderr } = await runBrowserTests(
    {
      'basic.test.ts': /* ts */ `
        import { expect, test } from 'vitest'
        import { page } from 'vitest/browser'

        test('fail', async () => {
          document.body.innerHTML = '<button>Done</button>'
          await page.getByRole('button').click()
          expect(1).toBe(2)
        })
      `,
    },
    { traceView: { ariaSnapshot: false } },
  )

  expect(extractTimelines(stderr)).toHaveLength(1)
  expect(extractPageTrees(stderr)).toEqual([])
})
