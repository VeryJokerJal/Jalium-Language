param(
    [Parameter(Mandatory,Position=0)][ValidateSet('sdk','build','check','asm','run','package','test','new','add','workspace','restore','sources','graph','pack','inspect','extract','assets','resolve','upgrade','update','remove','source','register','login','verify','logout','publish','search','registry')][string]$Action,
    [Parameter(Position=1)][string]$File,
    [Parameter(Position=2)][string]$Project,
    [Parameter(Position=3)][string]$Reference,
    [Parameter(Position=4)][string]$Range,
    [string]$Source,
    [switch]$SessionStdin,
    [switch]$SessionStdout,
    [switch]$Offline,
    [ValidateSet('console','ui','library','test')][string]$Type,
    [string]$Id,
    [string]$Version,
    [ValidateSet('source','portable','native')][string]$Kind,
    [switch]$Replace,
    [switch]$Watch,
    [Alias('o')][string]$OutputPath,
    [string]$Target,
    [string]$Format,
    [string]$Sign,
    [switch]$Release,
    [switch]$Ffi,
    [switch]$Shared,
    [switch]$Object,
    [switch]$Cxx,
    [string[]]$Link,
    [string]$Header,
    [switch]$UI,
    [string[]]$ProgramArgs = @()
)
. "$PSScriptRoot\bootstrap\io.ps1"
if (!$File -and $Action -notin @('registry','search','logout')) { throw "Missing argument for $Action" }
if ($Ffi -or $Shared -or $Object -or $Cxx -or $Link -or $Header) {
    if ($UI -or $Action -notin @('build','run')) { throw 'Use native interop with build or run' }
    $options = @('--ffi')
    if ($Shared) { $options += '--shared' }
    if ($Object) { $options += '--object' }
    if ($Cxx) { $options += '--cxx' }
    if ($Release) { $options += '--release' }
    if ($Header) { $options += @('--header', $Header) }
    if ($Target) { $options += @('--target', $Target) }
    if ($OutputPath) { $options += @('-o', $OutputPath) }
    foreach ($path in $Link) { $options += @('--link', $path) }
    if ($Action -eq 'run') { $options += @('--') + $ProgramArgs }
    $sdk = Join-Path $Root "bin/sdk/$(Get-JaliumWindowsTarget)/bin/jal.exe"
    if (![IO.File]::Exists($sdk)) { throw "Install the native SDK to enable C/C++ interop." }
    if ($Offline) { $options = @('--offline') + $options }
    & $sdk $Action.ToLowerInvariant() $File @options
    exit $LASTEXITCODE
}
if ($Action -eq 'package') {
    if (!$UI -or !$OutputPath) { throw 'Use package PROJECT -UI -o NEW_FILE.exe [-Target windows-x64] [-Release]' }
    if (!$Target) { $Target = Get-JaliumWindowsTarget }
    $options = @()
    if ($Release) { $options += '--release' }
    $sdk = Join-Path $Root "bin/sdk/$(Get-JaliumWindowsTarget)/bin/jal.exe"
    if ([IO.File]::Exists($sdk)) {
        if ($Offline) { $options += '--offline' }
        if ($Format) { $options += @('--format', $Format) }
        if ($Sign) { $options += @('--sign', $Sign) }
        & $sdk ui package $File --target $Target -o $OutputPath @options
    } else {
        & node "$PSScriptRoot\tools\ui-package.mjs" $File --target $Target -o $OutputPath @options
    }
    exit $LASTEXITCODE
}
if ($UI -and $Action -notin @('check','build')) { throw 'Use -UI with check or build' }
$sdk = Join-Path $Root "bin/sdk/$(Get-JaliumWindowsTarget)/bin/jal.exe"
if ($Action -ne 'asm' -and [IO.File]::Exists($sdk)) {
    $options = @()
    if ($UI) { $options += 'ui' }
    $options += $Action.ToLowerInvariant()
    if ($File) { $options += $File }
    if ($Project) { $options += $Project }
    if ($Reference) { $options += $Reference }
    if ($Range) { $options += $Range }
    if ($Source) { $options += @('--source', $Source) }
    if ($SessionStdin) { $options += '--session-stdin' }
    if ($SessionStdout) { $options += '--session-stdout' }
    if ($Offline) { $options += '--offline' }
    if ($Id) { $options += @('--id', $Id) }
    if ($Version) { $options += @('--version', $Version) }
    if ($Kind) { $options += @('--kind', $Kind) }
    if ($Type) { $options += @('--type', $Type) }
    if ($OutputPath) { $options += @('-o', $OutputPath) }
    if ($Target) { $options += @('--target', $Target) }
    if ($Release) { $options += '--release' }
    if ($Replace) { $options += '--replace' }
    if ($Watch) { $options += '--watch' }
    if ($Action -eq 'run' -and $ProgramArgs.Count) { $options += @('--') + $ProgramArgs }
    & $sdk @options
    exit $LASTEXITCODE
}
if ($Action -notin @('check','build','run','asm') -or $Project -or $Reference -or $Type -or $Replace -or $Watch) {
    throw "This command requires the native SDK at $sdk"
}
if ($Action -eq 'run') {
    if ($Target -or $OutputPath) { throw 'Use run FILE_OR_PROJECT [-Release]' }
    $node = (Get-Command node -CommandType Application -ErrorAction Stop).Source
    $runner = Join-Path $PSScriptRoot 'web\run.mjs'
    $program = (Resolve-Path -LiteralPath $File).ProviderPath
    if ($Release) { & $node $runner $program '--release' '--' @ProgramArgs }
    else { & $node $runner $program '--' @ProgramArgs }
    exit $LASTEXITCODE
}
if (!$Target) { $Target = Get-JaliumWindowsTarget }
if (![IO.File]::Exists($Seed)) { $Seed = Join-Path $Root 'bin\j0-self.exe' }
$targets = @{ 'windows-x64'='w'; 'windows-arm64'='v'; 'macos-x64'='d'; 'macos-arm64'='m'; 'linux-x64'='l'; 'linux-arm64'='a'; 'wasm32'='b'; 'macos-system'='j' }
if (!$targets.ContainsKey($Target)) { throw 'Unsupported target' }
$tag = $targets[$Target]
if ($Release) {
    if ($Action -ne 'build') { throw 'Use -Release with build' }
    $tag = 'R' + $tag
}
if ($Action -eq 'check') { $tag = '?' }
if ($Action -eq 'asm') { $Compiler = Join-Path $Root 'bootstrap\assembler.j0'; $tag = '' }
$inputPath = (Resolve-Path -LiteralPath $File).ProviderPath
$pieces = @()
if ($Action -ne 'asm' -and [IO.Directory]::Exists($inputPath)) {
    $pieces = Get-JaliumProjectFiles $inputPath
} elseif ($Action -ne 'asm' -and $inputPath.EndsWith('.jalproj', [StringComparison]::Ordinal)) {
    $pieces = Get-JaliumManifestFiles $inputPath
}
if ($pieces.Length -gt 1 -and [IO.File]::Exists($DirectCompiler)) {
    $tag = "P$($pieces.Length)`n$tag"
    $source = Join-JaliumSourceFiles $pieces 30
} elseif ($pieces.Length) {
    $source = Join-JaliumSourceFiles $pieces
} else {
    $source = [IO.File]::ReadAllBytes($inputPath)
}
if ($Action -ne 'asm' -and ([Text.Encoding]::ASCII.GetString($source) -cmatch 'Std|Big|Dec|[0-9a-fA-F_]{32}')) {
    $packagePath = Join-Path $Root 'stdlib\Std.jalpkg'
    if ($UI) { $packagePath = Join-Path $Root 'stdlib\Std.UI.jalpkg' }
    [byte[]]$package = @()
    if ([IO.File]::Exists($packagePath)) { $package = [IO.File]::ReadAllBytes($packagePath) }
    $request = [IO.MemoryStream]::new()
    try {
        $request.Write($package, 0, $package.Length)
        $request.Write([Text.Encoding]::ASCII.GetBytes($tag), 0, $tag.Length)
        $request.Write($source, 0, $source.Length)
        $source = $request.ToArray()
        $tag = "S$($package.Length)`n"
    } finally { $request.Dispose() }
}
try {
    if ($Action -ne 'asm' -and [IO.File]::Exists($DirectCompiler)) {
        $result = Invoke-JaliumCompiler $source $tag
    } else {
        $result = Invoke-JaliumMachine ([IO.File]::ReadAllBytes($Compiler)) $source $tag
    }
} catch {
    $detail = $_.Exception.Data
    if (!$detail.Contains('JaliumExitCode')) { throw }
    $message = [string]$detail['JaliumDiagnostic']
    if ($message -cmatch '^(Jalium line [0-9]+: )unit ([0-9]+):([0-9]+): ') {
        $path = $pieces[([int]$Matches[2]) - 1]
        $message = "${path}:$($Matches[3]): $($Matches[1])" + $message.Substring($Matches[0].Length)
    }
    [Console]::Error.Write($message)
    exit ([int]$detail['JaliumExitCode'])
}
if ($Action -ne 'check') {
    if (!$OutputPath) { throw 'Specify -o PATH for a new file.' }
    Write-JaliumFile ($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)) $result
}
