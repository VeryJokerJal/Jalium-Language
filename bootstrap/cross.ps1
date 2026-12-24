param([switch]$Replace)
. "$PSScriptRoot\io.ps1"
$text = Get-JaliumCompilerSource
$program = [IO.File]::ReadAllBytes($Compiler)
$machine = Join-Path $Root 'bin\j0-self.exe'
$tags = [ordered]@{ 'macos-arm64'='m'; 'macos-x64'='d'; 'linux-x64'='l'; 'linux-arm64'='a'; 'windows-x64'='w'; 'windows-arm64'='v' }
foreach ($target in $tags.Keys) {
    $releaseTag = 'R' + $tags[$target]
    $image = Invoke-JaliumCompiler $text $releaseTag
    $expected = Invoke-JaliumProcess $machine $program $text $releaseTag
    if ((Get-JaliumDigest $image) -ne (Get-JaliumDigest $expected)) {
        throw "Seed mismatch for $target"
    }
    $directory = Join-Path $Root "bin\hosts\$target"
    [void][IO.Directory]::CreateDirectory($directory)
    $name = if ($target.StartsWith('windows-')) { 'jalc.exe' } else { 'jalc' }
    Set-JaliumProduct (Join-Path $directory $name) $image $Replace.IsPresent
    Write-Output "$target  $($image.Length) bytes"
}
