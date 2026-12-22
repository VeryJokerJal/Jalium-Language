param([switch]$Replace)
# Execute from a Windows x64 or ARM64 shell. No compilation or signing tools required.
. "$PSScriptRoot\io.ps1"
[void][IO.Directory]::CreateDirectory((Join-Path $Root 'bin'))
$targetName = Get-JaliumWindowsTarget
$listing = Join-Path $PSScriptRoot "$targetName.hex"
$image = [IO.MemoryStream]::new()
foreach ($row in [IO.File]::ReadAllLines($listing)) {
    $pair = $row.Split('#')[0].Split(':')
    $image.Position = [Convert]::ToInt32($pair[0], 16)
    $digits = $pair[1].Replace(' ', '')
    for ($i = 0; $i -lt $digits.Length; $i += 2) {
        $image.WriteByte([Convert]::ToByte($digits.Substring($i, 2), 16))
    }
}
$expected = (Get-Content (Join-Path $PSScriptRoot 'SHA256SUMS') | Where-Object { $_.EndsWith("  $targetName") }).Split(' ')[0]
if ((Get-JaliumDigest $image.ToArray()) -ne $expected) { throw 'Byte listing mismatch' }
if ([IO.File]::Exists($Seed)) {
    $actual = Get-JaliumDigest ([IO.File]::ReadAllBytes($Seed))
    if ($actual -ne $expected) {
        $previous = (Get-Content (Join-Path $PSScriptRoot 'previous-seeds') | Where-Object { $_.EndsWith("  $targetName") }).Split(' ')[0]
        if ($actual -ne $previous) { throw 'Unrecognized J0. Refusing replacement.' }
    }
}
Set-JaliumProduct $Seed ($image.ToArray()) $Replace.IsPresent
$loader = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'assembler.j0'))
$source = [IO.File]::ReadAllBytes((Join-Path $Root 'compiler\assembler.jas'))
$rebuilt = Invoke-JaliumMachine $loader $source
if ((Get-JaliumDigest $loader) -ne (Get-JaliumDigest $rebuilt)) { throw 'Assembler mismatch (check LF endings)' }
$program = Invoke-JaliumMachine $rebuilt (Get-JaliumCompilerListing)
Set-JaliumProduct $Compiler $program $Replace.IsPresent
Write-Output 'J0 $targetName verified seed, assembler and compiler'
