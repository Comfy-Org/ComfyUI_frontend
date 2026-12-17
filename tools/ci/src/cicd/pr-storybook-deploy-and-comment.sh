#!/bin/bash
set -e

# Deploy Storybook to Cloudflare Pages and write section markdown.
# Usage: ./pr-storybook-deploy-and-comment.sh <pr_number> <branch_name> <status>
#
# When SUMMARY_FILE env var is set, the generated markdown is written there
# instead of posted as a standalone GitHub comment. The caller is then
# responsible for upserting that content into the unified PR report via the
# upsert-comment-section action.

# Input validation
# Validate PR number is numeric
case "$1" in
    ''|*[!0-9]*) 
        echo "Error: PR_NUMBER must be numeric" >&2
        exit 1
        ;;
esac
PR_NUMBER="$1"

# Sanitize and validate branch name (allow alphanumeric, dots, dashes, underscores, slashes)
BRANCH_NAME=$(echo "$2" | sed 's/[^a-zA-Z0-9._/-]//g')
if [ -z "$BRANCH_NAME" ]; then
    echo "Error: Invalid or empty branch name" >&2
    exit 1
fi

# Validate status parameter
STATUS="${3:-completed}"
case "$STATUS" in
    starting|completed) ;;
    *) 
        echo "Error: STATUS must be 'starting' or 'completed'" >&2
        exit 1
        ;;
esac


# Required environment variables
: "${GITHUB_TOKEN:?GITHUB_TOKEN is required}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"

# Cloudflare variables only required for deployment
if [ "$STATUS" = "completed" ]; then
    : "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required for deployment}"
    : "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required for deployment}"
fi

# Configuration
COMMENT_MARKER="<!-- STORYBOOK_BUILD_STATUS -->"

# Install wrangler if not available (output to stderr for debugging)
if ! command -v wrangler > /dev/null 2>&1; then
    echo "Installing wrangler 4.147.0..." >&2
    npm install -g wrangler@4.147.0 >&2 || {
        echo "Failed to install wrangler" >&2
        echo "failed"
        return
    }
fi

# Deploy Storybook report, WARN: ensure inputs are sanitized before calling this function
deploy_storybook() {
    dir="$1"
    branch="$2"
    
    [ ! -d "$dir" ] && echo "failed" && return
    
    project="${STORYBOOK_PAGES_PROJECT:-comfy-storybook}"
    case "$project" in
        ''|*[!a-z0-9-]*)
            echo "Error: invalid Pages project name" >&2
            echo "failed"
            return
            ;;
    esac
    
    echo "Deploying Storybook to project $project on branch $branch..." >&2
    
    # Try deployment up to 3 times
    i=1
    while [ $i -le 3 ]; do
        echo "Deployment attempt $i of 3..." >&2
        # Branch is already sanitized, use it directly
        if output=$(wrangler pages deploy "$dir" \
            --project-name="$project" \
            --branch="$branch" 2>&1); then
            
            # Extract URL from output (improved regex for valid URL characters)
            url=$(echo "$output" | grep -oE 'https://[a-zA-Z0-9.-]+\.pages\.dev\S*' | head -1)
            result="${url:-https://${branch}.${project}.pages.dev}"
            echo "Success! URL: $result" >&2
            echo "$result"  # Only this goes to stdout for capture
            return
        else
            echo "Deployment failed on attempt $i: $output" >&2
        fi
        [ $i -lt 3 ] && sleep 10
        i=$((i + 1))
    done
    
    echo "failed"
}

# Post or update GitHub comment, or write to SUMMARY_FILE if set.
# When SUMMARY_FILE is set, the caller (workflow) is responsible for upserting
# the content into the unified PR report via upsert-comment-section.
post_comment() {
    body="$1"

    if [ -n "${SUMMARY_FILE:-}" ]; then
        printf '%s\n' "$body" > "$SUMMARY_FILE" || { echo "Failed to write $SUMMARY_FILE" >&2; exit 1; }
        echo "Wrote storybook section to $SUMMARY_FILE" >&2
        return
    fi

    temp_file=$(mktemp)
    echo "$body" > "$temp_file"

    if command -v gh > /dev/null 2>&1; then
        # Find existing comment ID
        existing=$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" \
            --jq ".[] | select(.body | contains(\"$COMMENT_MARKER\")) | .id" | head -1)

        if [ -n "$existing" ]; then
            # Update specific comment by ID
            gh api --method PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$existing" \
                --field body="$(cat "$temp_file")"
        else
            gh pr comment "$PR_NUMBER" --body-file "$temp_file"
        fi
    else
        echo "GitHub CLI not available, outputting comment:"
        cat "$temp_file"
    fi

    rm -f "$temp_file"
}

# Main execution
if [ "$STATUS" = "starting" ]; then
    # When writing to SUMMARY_FILE, omit the standalone marker (the upsert
    # action uses its own section delimiters).
    if [ -n "${SUMMARY_FILE:-}" ]; then
        comment="## 🎨 Storybook: <img alt='loading' src='https://github.com/user-attachments/assets/755c86ee-e445-4ea8-bc2c-cca85df48686' width='14px' height='14px'/> Building..."
    else
        comment="$COMMENT_MARKER
## 🎨 Storybook: <img alt='loading' src='https://github.com/user-attachments/assets/755c86ee-e445-4ea8-bc2c-cca85df48686' width='14px' height='14px'/> Building..."
    fi
    post_comment "$comment"
    
elif [ "$STATUS" = "completed" ]; then
    # Deploy and post completion comment
    # Convert branch name to Cloudflare-compatible format (lowercase, only alphanumeric and dashes)
    cloudflare_branch=$(echo "$BRANCH_NAME" | tr '[:upper:]' '[:lower:]' | \
        sed 's/[^a-z0-9-]/-/g' | sed 's/--*/-/g' | sed 's/^-\|-$//g')
    
    STORYBOOK_DIR="${STORYBOOK_DIR:-storybook-static}"
    echo "Looking for Storybook build in: $STORYBOOK_DIR"
    
    # Deploy Storybook if build exists
    deployment_url="Not deployed"
    if [ -d "$STORYBOOK_DIR" ]; then
        echo "Found Storybook build, deploying..."
        url=$(deploy_storybook "$STORYBOOK_DIR" "$cloudflare_branch")
        if [ "$url" != "failed" ] && [ -n "$url" ]; then
            deployment_url="[View Storybook]($url)"
        else
            deployment_url="Deployment failed"
        fi
    else
        echo "Storybook build not found at $STORYBOOK_DIR"
    fi
    
    # Get workflow conclusion from environment or default to success
    WORKFLOW_CONCLUSION="${WORKFLOW_CONCLUSION:-success}"
    WORKFLOW_URL="${WORKFLOW_URL:-}"
    
    # Generate compact header based on conclusion
    if [ "$WORKFLOW_CONCLUSION" = "success" ]; then
        status_icon="✅"
        status_text="Built"
    elif [ "$WORKFLOW_CONCLUSION" = "skipped" ]; then
        status_icon="⏭️"
        status_text="Skipped"
    elif [ "$WORKFLOW_CONCLUSION" = "cancelled" ]; then
        status_icon="🚫"
        status_text="Cancelled"
    else
        status_icon="❌"
        status_text="Failed"
    fi

    # Build compact header with optional storybook link
    header="## 🎨 Storybook: $status_icon $status_text"
    if [ "$deployment_url" != "Not deployed" ] && [ "$deployment_url" != "Deployment failed" ] && [ "$WORKFLOW_CONCLUSION" = "success" ]; then
        header="$header — $deployment_url"
    fi

    if [ "$deployment_url" = "Deployment failed" ]; then
        header="$header

> ❌ Storybook deployment failed. [Open the workflow run]($WORKFLOW_URL), fix the deployment error and re-run the job."
    elif [ "$WORKFLOW_CONCLUSION" = "failure" ]; then
        header="$header

> ❌ Storybook failed. [Open the workflow run]($WORKFLOW_URL) and fix the build before merging."
    fi

    # Build details section
    details="<details>
<summary>Details</summary>

⏰ Completed at: $(date -u '+%m/%d/%Y, %I:%M:%S %p') UTC

**Links**
- [📊 View Workflow Run]($WORKFLOW_URL)"

    if [ "$deployment_url" != "Not deployed" ]; then
        if [ "$deployment_url" = "Deployment failed" ]; then
            details="$details
- ❌ Storybook deployment failed"
        elif [ "$WORKFLOW_CONCLUSION" != "success" ]; then
            details="$details
- ⚠️ Build failed — $deployment_url"
        fi
    elif [ "$WORKFLOW_CONCLUSION" != "success" ]; then
        details="$details
- ⏭️ Storybook deployment skipped (build did not succeed)"
    fi

    details="$details

</details>"

    # Omit standalone marker when writing to SUMMARY_FILE — the upsert action
    # adds its own section delimiters.
    if [ -n "${SUMMARY_FILE:-}" ]; then
        comment="$header

$details"
    else
        comment="$COMMENT_MARKER
$header

$details"
    fi

    post_comment "$comment"
fi
