import * as core from '@actions/core'
import * as github from '@actions/github'

async function run(): Promise<void> {
  const githubToken = core.getInput('github-token', {required: true})

  if (!github.context.payload || !github.context.payload.repository) {
    throw new Error('Can only be run from within the context of GitHub Actions')
  }

  const owner = github.context.payload.repository.owner.login
  const repo = github.context.payload.repository.name
  const run_id = github.context.runId

  const octokit = github.getOctokit(githubToken)

  const check_suite = await octokit.rest.actions.getWorkflowRun({
    owner,
    repo,
    run_id
  })
  if (check_suite.data.check_suite_id === undefined) {
    throw new Error("Couldn't find check_suite_id for current run")
  }

  const check_runs = await octokit.paginate(octokit.rest.checks.listForSuite, {
    owner,
    repo,
    check_suite_id: check_suite.data.check_suite_id,
    filter: 'all',
    per_page: 100
  })

  const all_annotations = new Map()

  for (const check_run of check_runs) {
    if (check_run.output.annotations_count === 0) continue
    if (all_annotations.has(check_run.name)) continue
    const annotations = await octokit.paginate(octokit.rest.checks.listAnnotations, {
      owner,
      repo,
      check_run_id: check_run.id,
      per_page: 100
    })
    if (annotations.some(({message}) => `${message}`.match(/^(No|\d+) annotation\(?s\)? found$/) !== null)) {
      annotations.length = 0
    }
    all_annotations.set(check_run.name, annotations)
  }

  core.info('Overview of jobs:')

  let count = 0
  for (const [name, annotations] of all_annotations) {
    if (annotations.length === 0) continue
    core.startGroup(name)
    for (const annotation of annotations) {
      const message = `${annotation.path}:${annotation.start_line} - ${annotation.message}`
      if (
        annotation.path === '.github' &&
        annotation.start_column === null &&
        (annotation.annotation_level === 'warning' || annotation.annotation_level === 'notice')
      ) {
        // Ignore warning/notice annotations to do with the CI. Likely *-latest upgrade notices
        core.info(`${message} (ignored)`)
      } else {
        count += 1
        switch (annotation.annotation_level) {
          case 'warning':
            core.warning(message)
            break
          case 'notice':
            core.notice(message)
            break
          case 'failure':
            core.error(message)
            break
          default:
            core.info(message)
        }
      }
    }
    core.endGroup()
  }

  if (count === 0) {
    core.info('No annotations found')
  } else {
    core.setFailed(`${count} annotation(s) found`)
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (e) {
    const error = e as Error
    core.setFailed(error.message)
  }
}

main()
