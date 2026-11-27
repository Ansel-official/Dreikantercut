# ============================================================================
#  生成 DreikanterCut 图标（无外部依赖，使用 .NET System.Drawing）
#  产物：app/assets/icon-192.png / icon-512.png
#        platforms/desktop/icon.ico（256 PNG 条目）
#        platforms/android/res/mipmap-*/ic_launcher.png
# ============================================================================
param(
  [string]$Root = (Split-Path -Parent $PSScriptRoot)
)

Add-Type -AssemblyName System.Drawing

function New-DkcBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = $size / 512.0
  # 背景圆角方块
  $pad = [int](24 * $s)
  $r = [int](112 * $s)
  $edge = $size - 2 * $pad
  $rect = New-Object System.Drawing.Rectangle -ArgumentList $pad, $pad, $edge, $edge
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
  $path.AddArc(($rect.Right - $d), $rect.Y, $d, $d, 270, 90)
  $path.AddArc(($rect.Right - $d), ($rect.Bottom - $d), $d, $d, 0, 90)
  $path.AddArc($rect.X, ($rect.Bottom - $d), $d, $d, 90, 90)
  $path.CloseFigure()
  $bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 20, 22, 24))
  $g.FillPath($bg, $path)

  # 两道白色竖线（片框）
  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 230, 232, 234))
  $barW = [int](38 * $s)
  $barY = [int](104 * $s)
  $barH = [int](304 * $s)
  $g.FillRectangle($white, [int](150 * $s), $barY, $barW, $barH)
  $g.FillRectangle($white, [int](324 * $s), $barY, $barW, $barH)

  # 琥珀色斜切刀
  $amber = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 227, 163, 60))
  $pts = @(
    (New-Object System.Drawing.PointF((110 * $s), (424 * $s))),
    (New-Object System.Drawing.PointF((110 * $s + 46 * $s), (424 * $s))),
    (New-Object System.Drawing.PointF((402 * $s), (88 * $s))),
    (New-Object System.Drawing.PointF((402 * $s - 46 * $s), (88 * $s)))
  )
  $g.FillPolygon($amber, [System.Drawing.PointF[]]$pts)

  $g.Dispose()
  return $bmp
}

function Save-Png([System.Drawing.Bitmap]$bmp, [string]$path) {
  $dir = Split-Path -Parent $path
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
}

# --- Web 图标 ---
$assets = Join-Path $Root 'app\assets'
foreach ($sz in @(192, 512)) {
  $bmp = New-DkcBitmap $sz
  Save-Png $bmp (Join-Path $assets "icon-$sz.png")
  $bmp.Dispose()
  Write-Host "app/assets/icon-$sz.png"
}

# --- Windows ico（256 PNG 条目）---
$icoDir = Join-Path $Root 'platforms\desktop'
if (-not (Test-Path $icoDir)) { New-Item -ItemType Directory -Force $icoDir | Out-Null }
$big = New-DkcBitmap 256
$ms = New-Object System.IO.MemoryStream
$big.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$big.Dispose()
$png = $ms.ToArray()
$ms.Dispose()

$icoPath = Join-Path $icoDir 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)          # reserved
$bw.Write([UInt16]1)          # type = icon
$bw.Write([UInt16]1)          # count
$bw.Write([Byte]0)            # width 256 -> 0
$bw.Write([Byte]0)            # height 256 -> 0
$bw.Write([Byte]0)            # palette
$bw.Write([Byte]0)            # reserved
$bw.Write([UInt16]1)          # color planes
$bw.Write([UInt16]32)         # bpp
$bw.Write([UInt32]$png.Length)
$bw.Write([UInt32]22)         # offset
$bw.Write($png)
$bw.Flush(); $bw.Close(); $fs.Close()
Write-Host "platforms/desktop/icon.ico ($([math]::Round((Get-Item $icoPath).Length/1KB,1)) KB)"

# --- Android mipmap ---
$res = Join-Path $Root 'platforms\android\res'
$sizes = @{ 'mipmap-mdpi' = 48; 'mipmap-hdpi' = 72; 'mipmap-xhdpi' = 96; 'mipmap-xxhdpi' = 144; 'mipmap-xxxhdpi' = 192 }
foreach ($k in $sizes.Keys) {
  $bmp = New-DkcBitmap $sizes[$k]
  Save-Png $bmp (Join-Path $res "$k\ic_launcher.png")
  $bmp.Dispose()
  Write-Host "android/res/$k/ic_launcher.png ($($sizes[$k])px)"
}

Write-Host '图标生成完成' -ForegroundColor Green
