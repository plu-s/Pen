# Builds build/icon.ico (16–256 px) from build/icon.png.
# The PNG must be a square master image (512×512 recommended).
Add-Type -AssemblyName System.Drawing

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$pngPath = Join-Path $root 'build\icon.png'
$icoPath = Join-Path $root 'build\icon.ico'
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$source = [System.Drawing.Image]::FromFile($pngPath)
$payloads = @()

foreach ($size in $sizes) {
  $bitmap = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $graphics.DrawImage($source, 0, 0, $size, $size)
  $graphics.Dispose()

  $rect = New-Object System.Drawing.Rectangle 0, 0, $size, $size
  $data = $bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $stride = $data.Stride
  $pixels = New-Object byte[] ($stride * $size)
  [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $pixels, 0, $pixels.Length)
  $bitmap.UnlockBits($data)

  $xor = New-Object System.Collections.Generic.List[byte]
  for ($row = $size - 1; $row -ge 0; $row--) {
    for ($col = 0; $col -lt $size; $col++) {
      $index = $row * $stride + $col * 4
      $xor.Add($pixels[$index])
      $xor.Add($pixels[$index + 1])
      $xor.Add($pixels[$index + 2])
      $xor.Add($pixels[$index + 3])
    }
  }

  $maskStride = [int]([math]::Ceiling($size / 32.0) * 4)
  $mask = New-Object byte[] ($maskStride * $size)
  for ($row = $size - 1; $row -ge 0; $row--) {
    $maskRow = ($size - 1 - $row) * $maskStride
    for ($col = 0; $col -lt $size; $col++) {
      $index = $row * $stride + $col * 4
      if ($pixels[$index + 3] -eq 0) {
        $mask[$maskRow + [int][math]::Floor($col / 8)] = $mask[$maskRow + [int][math]::Floor($col / 8)] -bor (0x80 -shr ($col % 8))
      }
    }
  }

  $stream = New-Object System.IO.MemoryStream
  $writer = New-Object System.IO.BinaryWriter $stream
  $writer.Write([int]40)
  $writer.Write([int]$size)
  $writer.Write([int]($size * 2))
  $writer.Write([int16]1)
  $writer.Write([int16]32)
  $writer.Write([int]0)
  $writer.Write([int]0)
  $writer.Write([int]0)
  $writer.Write([int]0)
  $writer.Write([int]0)
  $writer.Write($xor.ToArray())
  $writer.Write($mask)
  $writer.Flush()
  $payloads += ,$stream.ToArray()
  $writer.Dispose()
  $stream.Dispose()
  $bitmap.Dispose()
}
$source.Dispose()

$out = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter $out
$writer.Write([int16]0)
$writer.Write([int16]1)
$writer.Write([int16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $size = $sizes[$i]
  $payload = $payloads[$i]
  $dimension = if ($size -eq 256) { 0 } else { $size }
  $writer.Write([byte]$dimension)
  $writer.Write([byte]$dimension)
  $writer.Write([byte]0)
  $writer.Write([byte]0)
  $writer.Write([int16]1)
  $writer.Write([int16]32)
  $writer.Write([int]$payload.Length)
  $writer.Write([int]$offset)
  $offset += $payload.Length
}
foreach ($payload in $payloads) { $writer.Write($payload) }
$writer.Flush()
[System.IO.File]::WriteAllBytes($icoPath, $out.ToArray())
$writer.Dispose()
$out.Dispose()

Write-Output "icon.ico written: $((Get-Item $icoPath).Length) bytes"
