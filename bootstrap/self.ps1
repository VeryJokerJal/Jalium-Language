param([switch]$Replace,[string]$FromCompiler)
# Without -FromCompiler the native bootstrap starts with the matching machine-code seed.
. "$PSScriptRoot\io.ps1"
$hostTag = if ((Get-JaliumWindowsTarget) -eq 'windows-arm64') { 'v' } else { 'w' }
$releaseTag = "R$hostTag"
$compilerText = Get-JaliumCompilerSource
$sourceListing = Get-JaliumCompilerListing
if ($FromCompiler) {
    $from = (Resolve-Path -LiteralPath $FromCompiler).ProviderPath
    $digest = Get-JaliumDigest ([IO.File]::ReadAllBytes($from))
    $probe = Invoke-JaliumProcess $from $null $compilerText $releaseTag
    if ((Get-JaliumDigest $probe) -ne $digest) {
        $probe = Invoke-JaliumProcess $from $null $compilerText $hostTag
    }
    if ((Get-JaliumDigest $probe) -ne $digest) {
        throw 'The supplied compiler does not match this host and source tree.'
    }
    [void][IO.Directory]::CreateDirectory((Join-Path $Root 'bin'))
} else {
    & "$PSScriptRoot\seed.ps1" -Replace:$Replace
    $stageZero = [IO.File]::ReadAllBytes($Compiler)
}
$products = @(
    @{ Name='jalc.exe'; Tag=$releaseTag; Data=$compilerText },
    @{ Name='jalc.wasm'; Tag='b'; Data=$compilerText },
    @{ Name='jas.exe'; Tag=$hostTag; Data=[IO.File]::ReadAllBytes((Join-Path $Root 'compiler\assembler.jal')) },
    @{ Name='j0-self.exe'; Tag=$hostTag; Data=[IO.File]::ReadAllBytes((Join-Path $Root 'runtime\j0.jal')) },
    @{ Name='j0.wasm'; Tag='b'; Data=[IO.File]::ReadAllBytes((Join-Path $Root 'runtime\j0.jal')) }
)
# Keep an optional system-mode compiler synchronized across host changes.
if ([IO.File]::Exists((Join-Path $Root 'bin\system-jalc'))) {
    $products += @{ Name='system-jalc'; Tag='Rj'; Data=$compilerText }
}
foreach ($item in $products) {
    $path = Join-Path (Join-Path $Root 'bin') $item.Name
    if ($FromCompiler) {
        $built = Invoke-JaliumProcess $from $null $item.Data $item.Tag
    } else {
        $built = Invoke-JaliumMachine $stageZero $item.Data $item.Tag
    }
    Set-JaliumProduct $path $built $Replace.IsPresent
}
$loader = [IO.File]::ReadAllBytes((Join-Path $Root 'bootstrap\assembler.j0'))
$listing = [IO.File]::ReadAllBytes((Join-Path $Root 'compiler\assembler.jas'))
$assembler = Join-Path $Root 'bin\jas.exe'
$machine = Join-Path $Root 'bin\j0-self.exe'
if ($FromCompiler) {
    $stageZero = Invoke-JaliumProcess $assembler $null $sourceListing
    Set-JaliumProduct $Compiler $stageZero $Replace.IsPresent
}
foreach ($pass in 1..2) {
    $jas = Invoke-JaliumProcess $assembler $null $listing
    $copy = Invoke-JaliumProcess $machine $loader $listing
    if ((Get-JaliumDigest $jas) -ne (Get-JaliumDigest $loader) -or
        (Get-JaliumDigest $copy) -ne (Get-JaliumDigest $loader)) { throw 'Assembler mismatch' }
    $jasCompiler = Invoke-JaliumProcess $assembler $null $sourceListing
    $j0Compiler = Invoke-JaliumProcess $machine $loader $sourceListing
    if ((Get-JaliumDigest $jasCompiler) -ne (Get-JaliumDigest $stageZero) -or
        (Get-JaliumDigest $j0Compiler) -ne (Get-JaliumDigest $stageZero)) { throw 'J0 compiler mismatch' }
    foreach ($item in $products) {
        $path = Join-Path (Join-Path $Root 'bin') $item.Name
        $built = Invoke-JaliumCompiler $item.Data $item.Tag
        $viaJ0 = Invoke-JaliumProcess $machine $stageZero $item.Data $item.Tag
        if ((Get-JaliumDigest $built) -ne (Get-JaliumDigest ([IO.File]::ReadAllBytes($path))) -or
            (Get-JaliumDigest $viaJ0) -ne (Get-JaliumDigest $built)) {
            throw "Self-host mismatch for $path"
        }
    }
    Write-Output "Jalium Windows self-host pass $pass matched"
}
