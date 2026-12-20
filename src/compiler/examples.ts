import type { ProjectFile } from './types';

export interface ExamplePreset {
  id: string;
  name: string;
  category: string;
  description: string;
  stdinSample: string;
  files: ProjectFile[];
}

export const EXAMPLE_PRESETS: ExamplePreset[] = [
  {
    id: 'algorithms_stl',
    name: 'STL & Algorithms',
    category: 'Standard Library',
    description: 'Vector manipulation, sort, accumulate, range-for loops, and std::cout formatting.',
    stdinSample: '',
    files: [
      {
        path: 'main.cpp',
        content: `#include <iostream>
#include <vector>
#include <algorithm>
#include <numeric>

int add(int a, int b) {
    return a + b;
}

int main() {
    std::vector<int> values = {42, 7, 19, 3, 28, 12};
    values.push_back(add(5, 10));

    std::sort(values.begin(), values.end());
    int total = std::accumulate(values.begin(), values.end(), 0);

    std::cout << "Count: " << values.size() << std::endl;
    std::cout << "Sum: " << total << std::endl;
    for (int i = 0; i < 3; i++) {
        std::cout << "Top[" << i << "] = " << values[i] << std::endl;
    }
    return 0;
}
`,
      },
    ],
  },
  {
    id: 'cmake_multifile',
    name: 'CMake Multi-File Project',
    category: 'Project Discovery',
    description: 'Multi-file C++20 project with CMakeLists.txt, header dependencies, namespaces, and structs.',
    stdinSample: '',
    files: [
      {
        path: 'CMakeLists.txt',
        content: `cmake_minimum_required(VERSION 3.16)
project(vecmath LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
target_include_directories(vecmath PUBLIC include)
add_executable(vecmath src/main.cpp src/geometry.cpp)
`,
      },
      {
        path: 'include/geometry.hpp',
        content: `#pragma once

namespace geom {

struct Vec2 {
    double x;
    double y;

    Vec2(double x_val, double y_val) : x(x_val), y(y_val) {}

    double dot(const Vec2& other) const {
        return x * other.x + y * other.y;
    }

    Vec2 operator+(const Vec2& rhs) const {
        return Vec2(x + rhs.x, y + rhs.y);
    }
};

} // namespace geom
`,
      },
      {
        path: 'src/geometry.cpp',
        content: `#include "geometry.hpp"

double scale_sum(double a, double b, double factor) {
    return (a + b) * factor;
}

double scale_sum(double a, double b) {
    return (a + b) * 1.0;
}
`,
      },
      {
        path: 'src/main.cpp',
        content: `#include <iostream>
#include "geometry.hpp"

int main() {
    int x = 10;
    x++;
    std::cout << "Step value: " << x << std::endl;
    return 0;
}
`,
      },
    ],
  },
  {
    id: 'oop_raii',
    name: 'Classes, Inheritance & RAII',
    category: 'Object-Oriented',
    description: 'Abstract virtual interface, derived override, composition lowering, and Drop destructor.',
    stdinSample: '',
    files: [
      {
        path: 'shapes.cpp',
        content: `#include <iostream>
#include <string>

class Shape {
public:
    virtual double area() const = 0;
    virtual ~Shape() {}
};

class Rectangle : public Shape {
private:
    double width;
    double height;
public:
    Rectangle(double w, double h) : width(w), height(h) {}

    double area() const override {
        return width * height;
    }

    ~Rectangle() {
        std::cout << "Rectangle dropped" << std::endl;
    }
};

int main() {
    Rectangle rect(4.5, 6.0);
    std::cout << "Area: " << rect.area() << std::endl;
    return 0;
}
`,
      },
    ],
  },
  {
    id: 'smart_pointers',
    name: 'Smart Pointers & Ownership',
    category: 'Memory Model',
    description: 'Deterministic lowering of unique_ptr (Box), shared_ptr (Rc/Arc), and optional (Option).',
    stdinSample: '',
    files: [
      {
        path: 'ownership.cpp',
        content: `#include <iostream>
#include <memory>
#include <optional>
#include <string>

struct Resource {
    int id;
    Resource(int v) : id(v) {}
};

int main() {
    std::unique_ptr<Resource> owned = std::make_unique<Resource>(42);
    std::shared_ptr<Resource> shared = std::make_shared<Resource>(7);
    std::optional<int> maybeVal = 99;

    if (maybeVal.has_value()) {
        std::cout << "Optional: " << maybeVal.value() << std::endl;
    }
    std::cout << "Owned id: " << owned->id << std::endl;
    return 0;
}
`,
      },
    ],
  },
  {
    id: 'unsafe_boundary',
    name: 'Pointers & Safety Boundary',
    category: 'Strict Mode Demo',
    description: 'Contains raw pointers, reinterpret_cast, and goto to test Safe, Compatibility, and Strict modes.',
    stdinSample: '',
    files: [
      {
        path: 'raw_mem.cpp',
        content: `#include <iostream>

int read_ptr(int* ptr) {
    if (ptr == nullptr) {
        goto fallback;
    }
    return *ptr;
fallback:
    return -1;
}

int main() {
    int value = 123;
    int* p = &value;
    int result = read_ptr(p);
    std::cout << "Result: " << result << std::endl;
    return 0;
}
`,
      },
    ],
  },
  {
    id: 'concurrency_exc',
    name: 'Concurrency & Exceptions',
    category: 'Systems',
    description: 'std::thread, std::mutex, std::atomic memory ordering, and try/catch mapped honestly.',
    stdinSample: '',
    files: [
      {
        path: 'concurrent.cpp',
        content: `#include <iostream>
#include <thread>
#include <mutex>
#include <atomic>
#include <stdexcept>

int divide(int a, int b) {
    if (b == 0) {
        throw std::runtime_error("division by zero");
    }
    return a / b;
}

int main() {
    std::atomic<int> counter = 0;
    counter.fetch_add(1, std::memory_order_seq_cst);

    try {
        int q = divide(20, 4);
        std::cout << "Quotient: " << q << std::endl;
    } catch (const std::runtime_error& err) {
        std::cerr << "Error: " << err.what() << std::endl;
    }
    std::cout << "Counter: " << counter.load(std::memory_order_seq_cst) << std::endl;
    return 0;
}
`,
      },
    ],
  },
  {
    id: 'templates_lambdas',
    name: 'Templates & Lambdas',
    category: 'Generics',
    description: 'Generic template function, C++20 concept diagnostic, and lambda closure translation.',
    stdinSample: '',
    files: [
      {
        path: 'generics.cpp',
        content: `#include <iostream>

template <typename T>
T max_val(T a, T b) {
    return (a > b) ? a : b;
}

int main() {
    auto add_one = [](int x) { return x + 1; };
    int m = max_val(12, 27);
    std::cout << "Max: " << m << ", Next: " << add_one(m) << std::endl;
    return 0;
}
`,
      },
    ],
  },
];
