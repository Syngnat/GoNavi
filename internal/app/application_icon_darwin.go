//go:build darwin && cgo

package app

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa
#cgo LDFLAGS: -framework ImageIO
#import <Cocoa/Cocoa.h>
#import <ImageIO/ImageIO.h>
#import <dispatch/dispatch.h>
#import <stdlib.h>
#import <string.h>

// macOS Dock / Cmd+Tab 图标逻辑尺寸为 128pt（2x Retina 为 256px）。
// 以 512px 像素（4x 密度）+ 128pt 逻辑尺寸构造 NSImage：
// 既保证高倍率放大清晰度，又避免历史上把 1024px 直接当作 1024pt 设置后，
// AppKit 在 2x Retina 下额外光栅化 2048x2048 (16MB) + 原图 1024x1024 (4MB) = 20MB 常驻 CG Image。
static const CGFloat gonaviDockIconPointSize = 128.0;
static const int gonaviDockIconMaxPixelSize = 512;

static NSImage *gonaviCurrentDockIcon = nil;
static NSImage *gonaviAppliedDockIcon = nil;
static NSData *gonaviCurrentDockPNG = nil;
static int gonaviDockIconLaunchObserverInstalled = 0;
static int gonaviDockIconGeneration = 0;
static int gonaviSequoiaDockReplayPending = 0;

// macOS 15 is the only release that keeps a blank Dock tile after the first
// setApplicationIconImage:. macOS 26 already redraws that first image.
static int gonaviIsMacOS15(void) {
	return [[NSProcessInfo processInfo] operatingSystemVersion].majorVersion == 15;
}

static NSImage *gonaviNewDockImage(NSData *pngData) {
	if (pngData == nil || [pngData length] == 0) {
		return nil;
	}

	CGImageSourceRef source = CGImageSourceCreateWithData((CFDataRef)pngData, NULL);
	if (source != NULL) {
		NSDictionary *options = @{
			(NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
			(NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
			(NSString *)kCGImageSourceShouldCacheImmediately: @YES,
			(NSString *)kCGImageSourceThumbnailMaxPixelSize: @(gonaviDockIconMaxPixelSize),
		};
		CGImageRef thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, (CFDictionaryRef)options);
		CFRelease(source);
		if (thumbnail != NULL) {
			NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:thumbnail];
			CGImageRelease(thumbnail);
			if (rep != nil) {
				NSSize pointSize = NSMakeSize(gonaviDockIconPointSize, gonaviDockIconPointSize);
				[rep setSize:pointSize];
				NSImage *image = [[NSImage alloc] initWithSize:pointSize];
				[image addRepresentation:rep];
				[rep release];
				[image setTemplate:NO];
				return image;
			}
		}
	}

	NSImage *image = [[NSImage alloc] initWithData:pngData];
	if (image == nil) {
		return nil;
	}
	NSSize pointSize = NSMakeSize(gonaviDockIconPointSize, gonaviDockIconPointSize);
	for (NSImageRep *rep in [image representations]) {
		[rep setSize:pointSize];
	}
	[image setSize:pointSize];
	[image setTemplate:NO];
	return image;
}

static int gonaviInspectDockImageDimensions(const void *data, int length, double *outPointWidth, double *outPointHeight, int *outPixelWidth, int *outPixelHeight) {
	if (data == NULL || length <= 0) {
		return 0;
	}
	@autoreleasepool {
		NSData *pngData = [NSData dataWithBytes:data length:(NSUInteger)length];
		NSImage *image = gonaviNewDockImage(pngData);
		if (image == nil) {
			return 0;
		}
		if (outPointWidth != NULL) {
			*outPointWidth = (double)image.size.width;
		}
		if (outPointHeight != NULL) {
			*outPointHeight = (double)image.size.height;
		}
		int pxW = 0;
		int pxH = 0;
		for (NSImageRep *rep in [image representations]) {
			if ([rep pixelsWide] > pxW) {
				pxW = (int)[rep pixelsWide];
			}
			if ([rep pixelsHigh] > pxH) {
				pxH = (int)[rep pixelsHigh];
			}
		}
		if (outPixelWidth != NULL) {
			*outPixelWidth = pxW;
		}
		if (outPixelHeight != NULL) {
			*outPixelHeight = pxH;
		}
		[image release];
		return 1;
	}
}

static void gonaviApplyCurrentDockIcon(void) {
	if (NSApp == nil) {
		return;
	}
	// Sequoia ignores a second set of the same NSImage after it cached a blank
	// tile. Rebuild from the PNG so every apply is a distinct image.
	if (gonaviIsMacOS15()) {
		NSImage *fresh = gonaviNewDockImage(gonaviCurrentDockPNG);
		if (fresh == nil) {
			return;
		}
		[NSApp setApplicationIconImage:fresh];
		NSDockTile *tile = [NSApp dockTile];
		if (tile != nil) {
			[tile display];
		}
		NSImage *previousApplied = gonaviAppliedDockIcon;
		gonaviAppliedDockIcon = fresh;
		if (previousApplied != nil && previousApplied != fresh) {
			[previousApplied release];
		}
		return;
	}
	if (gonaviCurrentDockIcon == nil) {
		return;
	}
	[NSApp setApplicationIconImage:gonaviCurrentDockIcon];
}

static void gonaviInstallDockIconLaunchObserver(void) {
	if (gonaviDockIconLaunchObserverInstalled) {
		return;
	}
	gonaviDockIconLaunchObserverInstalled = 1;
	NSOperationQueue *mainQueue = [NSOperationQueue mainQueue];
	NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
	[center addObserverForName:NSApplicationDidFinishLaunchingNotification
	                    object:nil
	                     queue:mainQueue
	                usingBlock:^(NSNotification *note) {
		(void)note;
		gonaviApplyCurrentDockIcon();
	}];
	[center addObserverForName:NSApplicationDidBecomeActiveNotification
	                    object:nil
	                     queue:mainQueue
	                usingBlock:^(NSNotification *note) {
		(void)note;
		if (gonaviSequoiaDockReplayPending) {
			gonaviApplyCurrentDockIcon();
		}
	}];
}

static void gonaviScheduleDockIconReapply(int generation) {
	if (!gonaviIsMacOS15()) {
		dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
			gonaviApplyCurrentDockIcon();
		});
		return;
	}
	gonaviSequoiaDockReplayPending = 1;
	dispatch_async(dispatch_get_main_queue(), ^{
		if (generation != gonaviDockIconGeneration) {
			return;
		}
		gonaviApplyCurrentDockIcon();
	});
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
		if (generation != gonaviDockIconGeneration) {
			return;
		}
		gonaviApplyCurrentDockIcon();
	});
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
		if (generation != gonaviDockIconGeneration) {
			return;
		}
		gonaviApplyCurrentDockIcon();
		gonaviSequoiaDockReplayPending = 0;
	});
}

static void gonaviRememberDockIcon(NSImage *image, NSData *pngData) {
	NSData *previousPNG = gonaviCurrentDockPNG;
	gonaviCurrentDockPNG = gonaviIsMacOS15() ? [pngData copy] : nil;
	if (previousPNG != nil) {
		[previousPNG release];
	}

	NSImage *previous = gonaviCurrentDockIcon;
	gonaviCurrentDockIcon = image;
	gonaviDockIconGeneration++;
	gonaviApplyCurrentDockIcon();
	if (previous != nil && previous != image) {
		[previous release];
	}
	gonaviInstallDockIconLaunchObserver();
	gonaviScheduleDockIconReapply(gonaviDockIconGeneration);
}

// macOS 15 can clear the Dock tile when the icon is set before launch finishes,
// and it will not redraw that same NSImage later. Keep the PNG, hand Dock a
// new image on each apply, and repeat until the tile has settled.
static int gonaviSetApplicationIconFromPNG(const void *data, int length) {
	if (data == NULL || length <= 0) {
		return 0;
	}
	void *copied = malloc((size_t)length);
	if (copied == NULL) {
		return 0;
	}
	memcpy(copied, data, (size_t)length);
	const int copiedLength = length;
	dispatch_async(dispatch_get_main_queue(), ^{
		NSData *pngData = [NSData dataWithBytesNoCopy:copied
		                                       length:(NSUInteger)copiedLength
		                                 freeWhenDone:YES];
		NSImage *image = gonaviNewDockImage(pngData);
		if (image == nil) {
			return;
		}
		gonaviRememberDockIcon(image, pngData);
	});
	return 1;
}
*/
import "C"

import (
	"context"
	"errors"
	"unsafe"
)

func setApplicationIconPNG(png []byte, _ string, _ context.Context) (bool, error) {
	if len(png) == 0 {
		return false, errors.New("application icon PNG is empty")
	}
	if C.gonaviSetApplicationIconFromPNG(unsafe.Pointer(&png[0]), C.int(len(png))) == 0 {
		return false, errors.New("failed to create macOS application icon image")
	}
	return false, nil
}

func inspectMacDockImageDimensions(png []byte) (pointW, pointH float64, pixelW, pixelH int, ok bool) {
	if len(png) == 0 {
		return 0, 0, 0, 0, false
	}
	var cPointW, cPointH C.double
	var cPixelW, cPixelH C.int
	if C.gonaviInspectDockImageDimensions(
		unsafe.Pointer(&png[0]),
		C.int(len(png)),
		&cPointW,
		&cPointH,
		&cPixelW,
		&cPixelH,
	) == 0 {
		return 0, 0, 0, 0, false
	}
	return float64(cPointW), float64(cPointH), int(cPixelW), int(cPixelH), true
}
