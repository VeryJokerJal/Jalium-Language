# Embed the original Jalium.UI docs/assets/logo.png for offline JAL builds.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$gallery = Join-Path $PSScriptRoot "../gallery"
$source = [Drawing.Bitmap]::FromFile((Join-Path $gallery "assets/logo.png"))
$bitmap = [Drawing.Bitmap]::new(29,34)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
try {
    $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.DrawImage($source,0,0,29,34)
    $rows = foreach ($y in 0..33) {
        $bytes = foreach ($x in 0..28) {
            foreach ($b in [BitConverter]::GetBytes($bitmap.GetPixel($x,$y).ToArgb())) { '\x{0:x2}' -f $b }
        }
        '        do logoRow(' + $y + ',"' + ($bytes -join '') + '");'
    }
    $unit = @'
// Generated from gallery/assets/logo.png by tools/pack-gallery-logo.ps1.
logoRow(y,bytes:[u8]) noalloc = {
    each x<29 {hub[logoBase+y*29+x]->bytes[x*4:le32];}
    0;
}
drawLogo(x,y)? noalloc = {
    when hub[logoBase+986]==0 {
ROWS
        hub[logoBase+986]->1;
    }
    UI.image(x,y,29,1,hub[logoBase..logoBase+986])?;
}
'@
    $unit = $unit.Replace("ROWS",($rows -join [char]10)).Replace([string][char]13,"")
    [void][IO.Directory]::CreateDirectory((Join-Path $gallery "generated"))
    [IO.File]::WriteAllText((Join-Path $gallery "generated/logo.jal"),$unit+[char]10,[Text.UTF8Encoding]::new($false))
} finally {
    $graphics.Dispose()
    $bitmap.Dispose()
    $source.Dispose()
}
