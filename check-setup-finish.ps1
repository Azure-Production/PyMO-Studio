param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [string]$Screenshots,
  [string]$ExpectedVersion = '26.0（261230）'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$asm = [Reflection.Assembly]::LoadFile((Get-Item -LiteralPath $Setup).FullName)
$type = $asm.GetType('StudioSetup', $true)
$flags = [Reflection.BindingFlags] 'NonPublic,Instance'
$ctor = $type.GetConstructor($flags, $null, [Type[]]@([string], [bool]), $null)
function Invoke-Ui($ui, $method, [object[]]$arguments) {
  [void]$type.GetMethod($method, $flags).Invoke($ui, $arguments)
}
function Assert-Page($condition, $message) {
  if (!$condition) { throw $message }
}
function Save-Page($window, $name) {
  if (!$Screenshots) { return }
  $root = $window.Content
  $root.Measure([Windows.Size]::new(900, 568))
  $root.Arrange([Windows.Rect]::new(0, 0, 900, 568))
  $root.UpdateLayout()
  $image = [Windows.Media.Imaging.RenderTargetBitmap]::new(1350, 852, 144, 144, [Windows.Media.PixelFormats]::Pbgra32)
  $image.Render($root)
  $png = [Windows.Media.Imaging.PngBitmapEncoder]::new()
  $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($image))
  $s = [IO.File]::Create((Join-Path $Screenshots ($name + '.png')))
  try { $png.Save($s) } finally { $s.Dispose() }
}
foreach ($upgrade in @($false, $true)) {
  $ui = $ctor.Invoke([object[]]@([IO.Path]::Combine($env:LOCALAPPDATA, 'Programs\PyMO Studio'), $upgrade))
  $window = $type.GetField('window', $flags).GetValue($ui)
  Assert-Page (!!$window.FindName('WelcomePoster').Source) 'Welcome art is missing'
  Assert-Page ($window.FindName('Version').Text -eq "v$ExpectedVersion    ·    Windows x64") 'Wrong welcome version'
  if (!$upgrade) { Save-Page $window 'installer-welcome' }
  Invoke-Ui $ui 'StartProgressPage'
  Assert-Page ($window.FindName('BusyHeading').Text -eq $(if ($upgrade) { '正在升级' } else { '正在安装' })) 'Incorrect progress heading'
  Assert-Page ($window.FindName('BusyVersion').Text -eq "PyMO Studio  $ExpectedVersion") 'Wrong progress version'
  Invoke-Ui $ui 'Progress' @([int]42, '正在安装程序文件')
  $meter = $window.FindName('Meter')
  Assert-Page ($meter.Value -eq 42 -and $window.FindName('Percent').Text -eq '42%') 'Incorrect install progress'
  Assert-Page ($window.FindName('FeatureTitle').Text -eq '可观易用') 'Wrong first slide'
  if (!$upgrade) { Save-Page $window 'installer-feature-1' }
  $art = $window.FindName('SlideArt')
  $first = $art.Source
  # Mouse/touch share this method for turning a horizontal drag into a slide change.
  $type.GetField('gestureStart', $flags).SetValue($ui, [Windows.Point]::new(300, 100))
  Invoke-Ui $ui 'EndGesture' @([Windows.Point]::new(120, 105))
  Assert-Page ($window.FindName('FeatureTitle').Text -eq 'PyMO 轻量化' -and $art.Source -ne $first) 'Swipe did not advance to platform slide'
  $timer = $type.GetField('slideTimer', $flags).GetValue($ui)
  Assert-Page (!$timer.IsEnabled) 'Auto advance did not stop after manual navigation'
  if (!$upgrade) { Save-Page $window 'installer-feature-2' }
  $next = $window.FindName('NextSlide')
  $next.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Primitives.ButtonBase]::ClickEvent))
  Assert-Page ($window.FindName('FeatureNote').Text -eq '宣传图仅示意已支持的部分 AI Agent 平台，不代表已构成合作关系。') 'AI Agent disclaimer missing'
  Assert-Page ($meter.Value -eq 42) 'Changing slides moved install progress'
  if (!$upgrade) { Save-Page $window 'installer-feature-3' }
  Invoke-Ui $ui 'Finished'
  $expected = if ($upgrade) { '升级完成' } else { '安装完成' }
  Assert-Page ($window.FindName('Subtitle').Text -eq "PyMO Studio $ExpectedVersion 已准备就绪。") 'Wrong finish version'
  Assert-Page ($window.FindName('Heading').Text -eq $expected -and $window.FindName('StatusArea').Visibility -eq 'Collapsed' -and $window.FindName('Options').Visibility -eq 'Collapsed') 'Invalid finish page'
  Assert-Page ($window.FindName('CreditsArt').Visibility -eq 'Visible' -and !!$window.FindName('CreditsPoster').Source) 'Credits art missing'
  Assert-Page ($window.FindName('AnniversaryStory').Text -match 'S60.*《秋之回忆》') 'Anniversary story missing'
  Assert-Page ($window.FindName('AnniversaryTribute').Text -eq '向 PyMO 原作者 chen_xin_ming，以及每一位为 PyMO 做出贡献的开发者致敬。') 'Incorrect anniversary tribute'
  Assert-Page ($window.FindName('Primary').Content -eq '启动工作台' -and $window.FindName('Cancel').Content -eq '关闭') 'Invalid finish actions'
  if (!$upgrade) { Save-Page $window 'installer-finished' }
  $window.Close()
  [Console]::WriteLine("$expected | welcome, three slides, swipe, disclaimer, progress, credits and finish buttons passed")
}
