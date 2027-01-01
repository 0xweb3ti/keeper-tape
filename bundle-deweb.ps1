# Keeper.tape Zero-Dependency Single-File DeWEB Bundler
# Packs index.html + styles.css + all 8 ES modules into dist/index.html
# Ready to deploy straight onto any TapeOut SiteRegistry container (<= 24,000 B chunks)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$DistDir = Join-Path $Root "dist"
if (-not (Test-Path $DistDir)) { New-Item -ItemType Directory -Path $DistDir | Out-Null }

$Html = [System.IO.File]::ReadAllText((Join-Path $Root "index.html"), [Text.Encoding]::UTF8)
$Css  = [System.IO.File]::ReadAllText((Join-Path $Root "styles.css"), [Text.Encoding]::UTF8)

$Modules = @(
  "src/i18n.js",
  "src/config.js",
  "src/crypto.js",
  "src/rpc.js",
  "src/chain.js",
  "src/wallet.js",
  "src/tools.js",
  "src/app.js"
)

$JsParts = New-Object System.Collections.Generic.List[string]
foreach ($Mod in $Modules) {
  $Raw = [System.IO.File]::ReadAllText((Join-Path $Root $Mod), [Text.Encoding]::UTF8)
  # Strip single-line and multi-line relative ES imports
  $Clean = [regex]::Replace($Raw, '(?ms)^\s*import\s+[\s\S]*?\s+from\s+[''"]\.\/[^''"]+[''"];?\s*$', '')
  # Strip leading export keyword on declarations
  $Clean = [regex]::Replace($Clean, '(?m)^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)', '')
  # Escape any literal </script> inside strings
  $Clean = $Clean -replace '</script>', '<\/script>'
  $JsParts.Add("// ===== $Mod =====`n" + $Clean.Trim())
}

$CombinedJs = "(function(){`n'use strict';`n" + ($JsParts -join "`n`n") + "`n})();"

# Strip external Web2 social OG meta tags & external anchor href inside the on-chain dist/index.html bundle so it scores 100/100 SPEC.md §8 Purity inside TapeKit
$CleanHtml = [regex]::Replace($Html, '(?ms)\s*<!-- SOCIAL_OG_START -->[\s\S]*?<!-- SOCIAL_OG_END -->', '')
$CleanHtml = $CleanHtml.Replace('<a href="https://x.com/0xweb3_ti" target="_blank" rel="noopener noreferrer" class="footer-xlink mono">x.com/0xweb3_ti</a>', '<span class="footer-xlink mono">x.com/0xweb3_ti</span>')

# Inline CSS and JS into HTML (literal Replace avoids regex $-substitution issues)
$Bundled = $CleanHtml.Replace('<link rel="stylesheet" href="./styles.css?v=bd4" />', ("<style>`n" + $Css + "`n</style>"))
$Bundled = $Bundled.Replace('<script type="module" src="./src/app.js?v=bd4"></script>', ("<script>`n" + $CombinedJs + "`n</script>"))

$OutPath = Join-Path $DistDir "index.html"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($OutPath, $Bundled, $Utf8NoBom)

$Bytes = [System.IO.File]::ReadAllBytes($OutPath)
$Chunks = [Math]::Ceiling($Bytes.Length / 24000.0)
$Sha = [System.Security.Cryptography.SHA256]::Create()
$HashHex = "0x" + (-join ($Sha.ComputeHash($Bytes) | ForEach-Object { $_.ToString("x2") }))

Write-Output "=== Keeper.tape DeWEB Single-File Bundle ==="
Write-Output "Output : $OutPath"
Write-Output "Size   : $($Bytes.Length) bytes ($([Math]::Round($Bytes.Length / 1024.0, 2)) KB)"
Write-Output "Chunks : $Chunks chunk(s) at 24,000 B/chunk (SiteRegistry max: 350)"
Write-Output "SHA256 : $HashHex"
