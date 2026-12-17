# Append plugins at launch

Nextflow keeps only the last `plugins` block it reads. A `plugins` block in `nextflow-config`, such as nf-core's AWS full test adding `nf-slack`, therefore drops the pipeline's own plugins unless it repeats them. Those copies drift: nf-core/bamtofastq moved to `nf-schema@3.0.0` while its full test kept `2.7.2`. The launch API has no plugins field, and `/pipelines/info` does not return the pipeline's config, so the action cannot ask Platform for the plugin list. [nextflow-io/nextflow#7724](https://github.com/nextflow-io/nextflow/issues/7724) tracks merging plugin declarations in Nextflow itself.

## Decision

A `plugins` input lists plugins to add. When it is set, the action reads `nextflow.config` from the pipeline's GitHub repository through the GitHub contents API, at the final launch revision (input, then Launchpad, then the default branch). It takes plugin ids from that file, from any `plugins` block already in the launch config (Launchpad and `nextflow-config`), and from the input, in that order. Later entries for the same plugin replace earlier versions. The action appends one `plugins` block with the result to the launch config.

A `github-token` input, defaulting to `github.token`, authenticates the read so private repositories work. `GITHUB_API_URL` is honoured for GitHub Enterprise Server.

If the file cannot be read, or the pipeline is not on GitHub, the launch fails. Launching anyway would drop the pipeline's plugins.

The action adds the block after any Launchpad save. A saved copy would pin today's repository plugins and outrank later changes to them.

## Consequences

The action reads only top-level `plugins` blocks in `nextflow.config` and skips plugins declared in `includeConfig` files or profiles.

The generated block may also replace a `plugins` block in the compute environment's Nextflow config, depending on which config Platform applies last.

When Nextflow merges plugin declarations, this input can become a plain `plugins` block in the launch config.
