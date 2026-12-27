# Binary streams only. Avoid PowerShell's text transcoding on native pipes.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Seed = Join-Path $Root 'bin\j0.exe'
$Compiler = Join-Path $Root 'bin\jalc.j0'
$DirectCompiler = Join-Path $Root 'bin\jalc.exe'

function Invoke-JaliumProcess([string]$Executable, [byte[]]$Program, [byte[]]$Data, [string]$Tag = '') {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $Executable
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $proc = [Diagnostics.Process]::Start($start)
    $buffer = [IO.MemoryStream]::new()
    try {
        $err = $proc.StandardError.ReadToEndAsync()
        $copy = $proc.StandardOutput.BaseStream.CopyToAsync($buffer)
        $pipe = $proc.StandardInput.BaseStream
        if ($null -ne $Program) {
            $pipe.Write($Program, 0, $Program.Length)
            $pipe.WriteByte(0)
        }
        foreach ($symbol in $Tag.ToCharArray()) { $pipe.WriteByte([byte]$symbol) }
        $pipe.Write($Data, 0, $Data.Length)
        $pipe.Close()
        $proc.WaitForExit()
        [void]$copy.GetAwaiter().GetResult()
        $message = $err.GetAwaiter().GetResult()
        if ($proc.ExitCode) {
            if ($null -eq $Program) { $message += [Text.Encoding]::UTF8.GetString($buffer.ToArray()) }
            # Bootstrap callers still receive an exception. The command-line
            # entry point can return the compiler status without parsing text.
            $failure = [InvalidOperationException]::new("Jalium exit $($proc.ExitCode) $message")
            $failure.Data['JaliumExitCode'] = $proc.ExitCode
            $failure.Data['JaliumDiagnostic'] = $message
            throw $failure
        }
        return ,$buffer.ToArray()
    } finally {
        $buffer.Dispose()
        $proc.Dispose()
    }
}

function Write-JaliumFile([string]$Path, [byte[]]$Bytes) {
    $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try { $stream.Write($Bytes, 0, $Bytes.Length) } finally { $stream.Dispose() }
}

function Get-JaliumDigest([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Invoke-JaliumMachine([byte[]]$Program, [byte[]]$Data, [string]$Tag = '') {
    return ,(Invoke-JaliumProcess $Seed $Program $Data $Tag)
}

function Invoke-JaliumCompiler([byte[]]$Data, [string]$Tag) {
    return ,(Invoke-JaliumProcess $DirectCompiler $null $Data $Tag)
}

function Set-JaliumProduct([string]$Path, [byte[]]$Bytes, [bool]$Replace) {
    if (![IO.File]::Exists($Path)) {
        Write-JaliumFile $Path $Bytes
    } elseif ((Get-JaliumDigest ([IO.File]::ReadAllBytes($Path))) -ne (Get-JaliumDigest $Bytes)) {
        if (!$Replace) { throw "Different $Path exists. Use -Replace to rebuild it." }
        if ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint) {
            throw "Refusing a reparse point at $Path"
        }
        [IO.File]::WriteAllBytes($Path, $Bytes)
    }
    if ((Get-JaliumDigest ([IO.File]::ReadAllBytes($Path))) -ne (Get-JaliumDigest $Bytes)) {
        throw "Verification failed for $Path"
    }
}

function Get-JaliumProjectSource([string]$Directory, [switch]$UI) {
    [string[]]$pieces = @([IO.Directory]::GetFiles($Directory) | Where-Object {
        $name = [IO.Path]::GetFileName($_)
        !$name.StartsWith('.') -and $name.EndsWith('.jal', [StringComparison]::Ordinal)
    })
    if (!$pieces.Length) {
        $manifest = $Directory.TrimEnd([char[]]'\/') + '.jalproj'
        if ($UI -and [IO.File]::Exists($manifest)) { return ,(Get-JaliumManifestSource $manifest) }
        throw "No .jal files in $Directory"
    }
    [Array]::Sort($pieces, [StringComparer]::Ordinal)
    return ,(Join-JaliumSourceFiles $pieces)
}

function Get-JaliumManifestSource([string]$Path) {
    $directory = [IO.Path]::GetDirectoryName($Path)
    [string[]]$pieces = @(foreach ($name in [IO.File]::ReadAllLines($Path)) {
        if (!$name.Length) { continue }
        if ($name -cnotmatch '^([A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.jal$') {
            throw "Invalid project entry in $Path"
        }
        Join-Path $directory $name
    })
    if (!$pieces.Length) { throw "No .jal files in $Path" }
    return ,(Join-JaliumSourceFiles $pieces)
}

function Join-JaliumSourceFiles([string[]]$Pieces) {
    $stream = [IO.MemoryStream]::new()
    try {
        $first = $true
        foreach ($path in $pieces) {
            if (!$first) { $stream.WriteByte(10) }
            $first = $false
            $bytes = [IO.File]::ReadAllBytes($path)
            $stream.Write($bytes, 0, $bytes.Length)
        }
        return ,$stream.ToArray()
    } finally {
        $stream.Dispose()
    }
}

function Get-JaliumCompilerSource {
    return ,(Get-JaliumProjectSource (Join-Path $Root 'compiler\self'))
}

function Get-JaliumCompilerListing {
    $parts = [IO.MemoryStream]::new()
    try {
        foreach ($name in @('frontend','answers','relations','native','arm64','x64','elf-pe','wasm','macho')) {
            $bytes = [IO.File]::ReadAllBytes((Join-Path $Root "compiler\$name.jas"))
            $parts.Write($bytes, 0, $bytes.Length)
            $parts.WriteByte(10)
        }
        return ,$parts.ToArray()
    } finally {
        $parts.Dispose()
    }
}

function Get-JaliumWindowsTarget {
    if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') {
        return 'windows-arm64'
    }
    return 'windows-x64'
}
