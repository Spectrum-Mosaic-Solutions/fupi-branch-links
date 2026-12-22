# Fupi Branch Links

One short link and QR code for each pull request, always on its latest preview.

- **A preview deploys:** the pull request gets a comment with a short link and a QR code to scan with your phone.
- **You push again:** the same link and code open the new preview.
- **You merge:** the link goes to your live site, so copies in chats, tickets and emails keep working.
- **You close without merging:** the link turns off. Reopening turns it back on.

It works with any host that tells GitHub about its preview deployments and their addresses. For one that does not, see [Pass the address yourself](#pass-the-address-yourself).

## Set it up

You need a [Fupi](https://fupi.to) paid plan, because the action uses an API key.

1. In Fupi, open **API keys** and make a key.
2. In your GitHub repository, open **Settings**, then **Secrets and variables**, then **Actions**. Add a secret named `FUPI_API_KEY`.
3. Add this file to your default branch as `.github/workflows/fupi.yml`, with your live site's address:

```yaml
name: Fupi branch link
on:
  deployment_status:
  pull_request:
    types: [closed, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  link:
    if: github.event_name == 'pull_request' || github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: Spectrum-Mosaic-Solutions/fupi-branch-links@v1
        with:
          api-key: ${{ secrets.FUPI_API_KEY }}
          production-url: https://www.example.com
```

4. **On Vercel, turn on the signal the action listens for.** New Vercel projects have it off. In your Vercel project, open **Settings**, then **Git**, and turn on **deployment_status Events**. Then push again, because Vercel does not send it for earlier previews.

If a preview deploys and no comment appears, check that your host is creating deployments: they are listed under **Deployments** on your repository's page.

## Inputs

| Input | Needed | What it does |
| --- | --- | --- |
| `api-key` | Yes | A Fupi API key, from a secret |
| `production-url` | Yes | Where the link goes after a merge |
| `url` | No | The preview address. Left out, it comes from the deployment. |
| `environment` | No | Only act on this deployment environment. See [Several apps](#several-apps-in-one-repository). |
| `domain` | No | One of your custom domains on Fupi |
| `key` | No | The link's ending, with `{number}` where the pull request's number goes, such as `shop-{number}` |
| `comment` | No | `false` to skip the comment |
| `fail-on-error` | No | `true` to fail the job when the link cannot be made or changed. Normally that is only a warning. |
| `github-token` | No | Another token to read the pull request and write the comment with |

## Outputs

`short-url`, `qr-url` (a PNG) and `link-id`.

## Pass the address yourself

If your own workflow deploys the preview, add the action after that step, in a workflow that runs on `pull_request`:

```yaml
      - uses: Spectrum-Mosaic-Solutions/fupi-branch-links@v1
        with:
          api-key: ${{ secrets.FUPI_API_KEY }}
          production-url: https://www.example.com
          url: ${{ steps.deploy.outputs.url }}
```

Keep the file from the setup steps too, without `deployment_status`, so the link changes when the pull request closes.

## Several apps in one repository

Without `environment`, every preview in the repository moves the same link. To give each app its own link, add one job for each, with the environment's exact name as GitHub shows it.

## Good to know

- **The random letters in the ending are not a password.** They stop people guessing the next pull request's link. If a preview must stay private, use your host's own protection. Vercel asks people to sign in to see a preview unless you change that, on a phone too. A `key` you choose has no random letters.
- **Pull requests from forks get no link,** because GitHub does not share secrets with them. Dependabot's need the key saved as a Dependabot secret too.
- **Each pull request uses one link** from your plan's monthly allowance.
- **A moved link can take a minute or so** to change everywhere.
- **After a merge, the link changes at once,** so it may open the old live site until your deployment finishes.
- **GitHub may not run workflows for a pull request with merge conflicts.** If you close one like that, turn its link off in Fupi.
- **Links are found by their note and the `github` tag.** Leave both as they are. The action never changes a link it did not make, or one that is locked.

## Security

The action has no dependencies and never checks out or runs your code. It sends your API key only to `app.fupi.to`.

## Licence

MIT
