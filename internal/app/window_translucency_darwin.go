//go:build darwin && cgo

package app

/*
#cgo CFLAGS: -x objective-c -fblocks
#cgo LDFLAGS: -framework Cocoa
#cgo LDFLAGS: -framework WebKit
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <dispatch/dispatch.h>

static BOOL gonaviTranslucencyConfigured = NO;
static BOOL gonaviTranslucencyAppliedToAnyWindow = NO;
static double gonaviLastEffectAlpha = 0.0;
static int gonaviLastWindowOpaque = 1;
static int gonaviLastDarkAppearance = 0;

static BOOL gonaviViewContainsWebView(NSView *rootView) {
	if (rootView == nil) {
		return NO;
	}
	for (NSView *subview in [rootView subviews]) {
		if ([subview isKindOfClass:[WKWebView class]] || gonaviViewContainsWebView(subview)) {
			return YES;
		}
	}
	return NO;
}

static NSColor *gonaviOpaqueBackgroundColor(BOOL applyAppearance, int darkAppearance) {
	if (!applyAppearance) {
		return [NSColor windowBackgroundColor];
	}
	if (darkAppearance != 0) {
		return [NSColor colorWithSRGBRed:0.11 green:0.12 blue:0.14 alpha:1.0];
	}
	return [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:1.0];
}

static void gonaviSetWebViewsOpaque(NSView *rootView, BOOL opaque, NSColor *opaqueColor) {
	if (rootView == nil) {
		return;
	}
	for (NSView *subview in [rootView subviews]) {
		if ([subview isKindOfClass:[WKWebView class]]) {
			WKWebView *webView = (WKWebView *)subview;
			@try {
				[webView setValue:@(opaque) forKey:@"drawsBackground"];
			} @catch (NSException *ignored) {
				(void)ignored;
			}
			if (@available(macOS 12.0, *)) {
				webView.underPageBackgroundColor = opaque ? opaqueColor : [NSColor clearColor];
			}
		} else {
			gonaviSetWebViewsOpaque(subview, opaque, opaqueColor);
		}
	}
}

static BOOL gonaviApplyTranslucencyPolicyToWindow(NSWindow *window, double effectAlpha, int windowOpaque, BOOL applyAppearance, int darkAppearance) {
	if (window == nil || [window isKindOfClass:[NSPanel class]]) {
		return NO;
	}
	NSView *contentView = [window contentView];
	if (contentView == nil || !gonaviViewContainsWebView(contentView)) {
		return NO;
	}

	CGFloat cornerRadius = 14.0;
	[window setHasShadow:YES];
	[window setMovableByWindowBackground:YES];

	NSAppearance *appearance = nil;
	if (applyAppearance) {
		if (@available(macOS 10.14, *)) {
			appearance = [NSAppearance appearanceNamed:(darkAppearance != 0
				? NSAppearanceNameDarkAqua
				: NSAppearanceNameAqua)];
			[window setAppearance:appearance];
		}
	}

	[contentView setWantsLayer:YES];
	[[contentView layer] setCornerRadius:cornerRadius];
	[[contentView layer] setMasksToBounds:YES];

	// 只有在明确启用模糊（effectAlpha > 0）时才挂载活跃的 NSVisualEffectView；
	// 其余场景（默认不透明或仅半透明无模糊）直接移除它，立即释放约 16-20MB 的 CGImage/IOSurface 离屏模糊缓存。
	if (effectAlpha > 0.001) {
		NSVisualEffectView *effectView = nil;
		for (NSView *subview in [contentView subviews]) {
			if ([subview isKindOfClass:[NSVisualEffectView class]]) {
				effectView = (NSVisualEffectView *)subview;
				break;
			}
		}
		if (effectView == nil) {
			effectView = [[NSVisualEffectView alloc] initWithFrame:[contentView bounds]];
			[effectView setAutoresizingMask:NSViewWidthSizable | NSViewHeightSizable];
			[contentView addSubview:effectView positioned:NSWindowBelow relativeTo:nil];
			[effectView release];
		}
		if (@available(macOS 10.14, *)) {
			[effectView setMaterial:NSVisualEffectMaterialHUDWindow];
		}
		[effectView setBlendingMode:NSVisualEffectBlendingModeBehindWindow];
		if (appearance != nil) {
			[effectView setAppearance:appearance];
		}
		[effectView setHidden:NO];
		[effectView setState:NSVisualEffectStateActive];
		[effectView setAlphaValue:effectAlpha];
		[effectView setWantsLayer:YES];
		[[effectView layer] setCornerRadius:cornerRadius];
		[[effectView layer] setMasksToBounds:YES];
	} else {
		NSArray<NSView *> *subviews = [NSArray arrayWithArray:[contentView subviews]];
		for (NSView *subview in subviews) {
			if ([subview isKindOfClass:[NSVisualEffectView class]]) {
				NSVisualEffectView *effectView = (NSVisualEffectView *)subview;
				[effectView setState:NSVisualEffectStateInactive];
				[effectView setAlphaValue:0.0];
				[effectView setHidden:YES];
				[effectView removeFromSuperview];
			}
		}
	}

	if (windowOpaque != 0) {
		NSColor *opaqueBg = gonaviOpaqueBackgroundColor(applyAppearance, darkAppearance);
		[window setOpaque:YES];
		[window setBackgroundColor:opaqueBg];
		if (applyAppearance) {
			[[contentView layer] setBackgroundColor:[opaqueBg CGColor]];
		}
		gonaviSetWebViewsOpaque(contentView, YES, opaqueBg);
	} else {
		[window setOpaque:NO];
		[window setBackgroundColor:[NSColor clearColor]];
		[[contentView layer] setBackgroundColor:[[NSColor clearColor] CGColor]];
		gonaviSetWebViewsOpaque(contentView, NO, nil);
	}
	return YES;
}

static void gonaviTuneWindowTranslucency(NSWindow *window) {
	if (window == nil) {
		return;
	}
	if (gonaviTranslucencyConfigured) {
		if (gonaviApplyTranslucencyPolicyToWindow(window, gonaviLastEffectAlpha, gonaviLastWindowOpaque, YES, gonaviLastDarkAppearance)) {
			gonaviTranslucencyAppliedToAnyWindow = YES;
		}
		return;
	}
	// 前端外观设置到达之前不覆盖系统明暗外观（避免暗色模式下白屏闪动），
	// 仅先停用并移除 Wails 启动时挂载的模糊视图，避免首屏白白分配约 20MB 模糊表面。
	gonaviApplyTranslucencyPolicyToWindow(window, 0.0, 1, NO, 0);
}

// macOS 默认在窗口未激活时只让第一次点击激活窗口，不把这次点击交给页面控件。
// Wails v3 没有覆写 WKWebView 的 acceptsFirstMouse，于是从别的应用切回来时，
// 第一次点工具栏或插件按钮看起来完全没反应。这里只给 WebView 相关类补方法，
// 不改 NSView 的全局行为。
static BOOL gonaviAcceptsFirstMouse(id self, SEL _cmd, NSEvent *event) {
	(void)self;
	(void)_cmd;
	(void)event;
	return YES;
}

static void gonaviInstallAcceptsFirstMouseForClass(Class cls) {
	if (cls == Nil) {
		return;
	}
	SEL selector = @selector(acceptsFirstMouse:);
	if (class_addMethod(cls, selector, (IMP)gonaviAcceptsFirstMouse, "c@:@")) {
		return;
	}
	Method method = class_getInstanceMethod(cls, selector);
	if (method != NULL) {
		method_setImplementation(method, (IMP)gonaviAcceptsFirstMouse);
	}
}

static void gonaviInstallAcceptsFirstMouse(void) {
	gonaviInstallAcceptsFirstMouseForClass([WKWebView class]);
	gonaviInstallAcceptsFirstMouseForClass(NSClassFromString(@"WKContentView"));
}

static void gonaviApplyWindowTranslucencyFix() {
	gonaviInstallAcceptsFirstMouse();
	// 仅在首屏窗口创建初期补齐圆角/阴影并释放默认模糊视图；
	// 一旦前端通过 SetWindowTranslucency 明确配置并已落到窗口，后续 tick 立即跳过。
	for (int i = 0; i < 4; i++) {
		dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(i * 300 * NSEC_PER_MSEC)), dispatch_get_main_queue(), ^{
			if (gonaviTranslucencyConfigured && gonaviTranslucencyAppliedToAnyWindow) {
				return;
			}
			for (NSWindow *window in [NSApp windows]) {
				gonaviTuneWindowTranslucency(window);
			}
		});
	}
}

// 分别设置 NSVisualEffectView 的透明度和窗口不透明标志。
// 无模糊的半透明窗口需要 effect alpha=0 且 windowOpaque=false，二者不能绑定。
static void gonaviSetWindowTranslucency(double effectAlpha, int windowOpaque, int darkAppearance) {
	dispatch_async(dispatch_get_main_queue(), ^{
		gonaviTranslucencyConfigured = YES;
		gonaviLastEffectAlpha = effectAlpha;
		gonaviLastWindowOpaque = windowOpaque;
		gonaviLastDarkAppearance = darkAppearance;
		for (NSWindow *window in [NSApp windows]) {
			if (gonaviApplyTranslucencyPolicyToWindow(window, effectAlpha, windowOpaque, YES, darkAppearance)) {
				gonaviTranslucencyAppliedToAnyWindow = YES;
			}
		}
	});
}
*/
import "C"

func applyMacWindowTranslucencyFix() {
	C.gonaviApplyWindowTranslucencyFix()
}

// setMacWindowTranslucency 根据用户外观设置动态调整 macOS 窗口透明度。
// opacity=1.0 且 blur=0 时关闭 NSVisualEffectView（alpha=0），窗口标记为 opaque，
// GPU 不再持续计算窗口背后的模糊合成，显著降低 CPU/GPU 温度。
func setMacWindowTranslucency(opacity float64, blur float64, darkAppearance bool) {
	policy := resolveMacWindowTranslucencyPolicy(opacity, blur, darkAppearance)
	windowOpaque := C.int(0)
	if policy.windowOpaque {
		windowOpaque = C.int(1)
	}
	darkAppearanceValue := C.int(0)
	if policy.darkAppearance {
		darkAppearanceValue = C.int(1)
	}
	C.gonaviSetWindowTranslucency(C.double(policy.effectAlpha), windowOpaque, darkAppearanceValue)
}
