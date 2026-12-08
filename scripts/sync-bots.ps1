# Manual local refresh. Only verified IDs, titles, Bot names and avatar filenames go on disk.
$ErrorActionPreference = 'Stop'
$orca = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } else { 'orca' }
$src = Join-Path $PSScriptRoot '../src'
function Invoke-OrcaJson {
  $response = & $orca @args --json | ConvertFrom-Json
  if (!$response.ok) { throw $response.error.code }
  $response.result
}
function BareId($id) { ([string]$id) -replace '^chat:', '' -replace '^orca_session_id:', '' }
function PaneSessionId($pane) {
  if ($pane -match '^structured-agent-session-(?!bot-group-member-)([^:]+):[^:]+$') { $Matches[1] }
}

$inventory = Invoke-OrcaJson worktree ps --limit 10000 --environment local
if ($inventory.truncated) { throw 'Workspace inventory is incomplete; previous layout kept.' }
$native = (Invoke-OrcaJson plugin dev request local.session-deck deck.get --data '{"refresh":true}').result
if (!$native -or $native.error) { throw 'Native inventory unavailable; previous layout kept.' }
$homes = @($inventory.worktrees | Where-Object { $_.botHome -eq $true -and $_.hostId -eq 'local' })
$avatarRoot = [IO.Path]::GetFullPath((Join-Path $HOME '.orca/bots')) + [IO.Path]::DirectorySeparatorChar
$avatarOutput = Join-Path $src 'avatars'
$entries = @(
  foreach ($botHome in $homes) {
    $homeRows = @($native.sessions | Where-Object { $_.workspaceId -eq $botHome.worktreeId -and !$_.terminalId })
    if (!$homeRows.Count) { continue }
    $avatarName = $null
    $avatarPath = [IO.Path]::GetFullPath((Join-Path $botHome.path 'avatar.png'))
    if ($avatarPath.StartsWith($avatarRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $avatarPath -PathType Leaf)) {
      $file = Get-Item -LiteralPath $avatarPath
      if ($file.Length -le 1MB -and !$file.LinkType -and !(Get-Item -LiteralPath $file.DirectoryName).LinkType) {
        [IO.Directory]::CreateDirectory($avatarOutput) | Out-Null
        $avatarName = (Get-FileHash -LiteralPath $avatarPath -Algorithm SHA256).Hash.ToLowerInvariant() + '.png'
        $target = Join-Path $avatarOutput $avatarName
        if (!(Test-Path -LiteralPath $target)) { Copy-Item -LiteralPath $avatarPath -Destination $target }
      }
    }
    foreach ($nativeParent in $homeRows) {
      $parent = @($botHome.agents | Where-Object {
        $candidate = PaneSessionId $_.paneKey
        $candidate -and ($candidate -eq (BareId $nativeParent.sessionId) -or (BareId $_.orcaSessionId) -eq (BareId $nativeParent.sessionId))
      })
      $children = @(
        if ($parent.Count -eq 1) {
          foreach ($workspace in $inventory.worktrees) {
            foreach ($child in $workspace.agents) {
              if ($child.parentPaneKey -ne $parent[0].paneKey) { continue }
              $session = PaneSessionId $child.paneKey
              if (!$session) { continue }
              $nativeChild = @($native.sessions | Where-Object {
                $_.workspaceId -in @($workspace.worktreeId, $workspace.address.worktree) -and
                (BareId $_.sessionId) -in @($session, (BareId $child.orcaSessionId))
              })
              if ($nativeChild.Count -eq 1) {
                @{ workspaceId = $nativeChild[0].workspaceId; sessionId = $nativeChild[0].sessionId }
              }
            }
          }
        }
      )
      @{ homeWorkspaceId = $botHome.worktreeId; parentSessionId = $nativeParent.sessionId; avatar = $avatarName; children = $children }
    }
  }
)
$path = Join-Path $src 'bot-layout.local.json'
$temp = "$path.new"
[IO.File]::WriteAllText($temp, (ConvertTo-Json -InputObject $entries -Depth 5) + "`n")
$titleStats = & node --disable-warning=ExperimentalWarning (Join-Path $PSScriptRoot 'enrich-bot-layout.mjs') $temp
if ($LASTEXITCODE -ne 0) { throw 'Bot title enrichment failed; previous layout kept.' }
$titleStats = $titleStats | ConvertFrom-Json
[IO.File]::Move($temp, $path, $true)
[pscustomobject]@{
  botHomeWorkspaces = $homes.Count
  nativeBotLights = $entries.Count
  avatarLights = @($entries | Where-Object avatar).Count
  verifiedLinks = @($entries | ForEach-Object children).Count
  exactChatTitles = $titleStats.exactChatTitles
  unmatchedChatTitles = $titleStats.unmatchedChatTitles
  ambiguousChatTitles = $titleStats.ambiguousChatTitles
  untitledChats = $titleStats.untitledChats
} | ConvertTo-Json
