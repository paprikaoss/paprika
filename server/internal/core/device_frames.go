package core

import "strings"

// DevicePreset defines a built-in frame screen size preset (PAP-A-107).
type DevicePreset struct {
	ID       string
	Category string
	Width    float64
	Height   float64
	Bezel    string
}

// DevicePresets mirrors packages/core/src/deviceFrames.ts.
var DevicePresets = []DevicePreset{
	{ID: "ios-phone", Category: "mobile", Width: 390, Height: 844, Bezel: "ios-phone"},
	{ID: "android-phone", Category: "mobile", Width: 412, Height: 915, Bezel: "android-phone"},
	{ID: "ios-tablet", Category: "tablet", Width: 820, Height: 1180, Bezel: "ios-tablet"},
	{ID: "android-tablet", Category: "tablet", Width: 800, Height: 1280, Bezel: "android-tablet"},
	{ID: "notebook-13", Category: "notebook", Width: 1280, Height: 800, Bezel: "notebook"},
	{ID: "notebook-15", Category: "notebook", Width: 1440, Height: 900, Bezel: "notebook"},
	{ID: "desktop-mac", Category: "desktop", Width: 1440, Height: 900, Bezel: "desktop-mac"},
	{ID: "desktop-pc", Category: "desktop", Width: 1920, Height: 1080, Bezel: "desktop-pc"},
}

var devicePresetMap = func() map[string]DevicePreset {
	m := make(map[string]DevicePreset, len(DevicePresets))
	for _, p := range DevicePresets {
		m[p.ID] = p
	}
	return m
}()

// DevicePresetIDList returns a comma-separated list of valid preset IDs for actionable error messages.
func DevicePresetIDList() string {
	ids := make([]string, len(DevicePresets))
	for i, p := range DevicePresets {
		ids[i] = p.ID
	}
	return strings.Join(ids, ", ")
}

// LookupDevicePreset returns the preset matching id, if any.
func LookupDevicePreset(id string) (DevicePreset, bool) {
	p, ok := devicePresetMap[id]
	return p, ok
}
